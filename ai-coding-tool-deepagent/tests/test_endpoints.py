"""离线自测：用量统计 / 事件回放 / 思考记录 / 工具历史 / apply-diff 路径防护 / stats 汇总。

不依赖 LLM、网络与 zvec，直接用 venv python 运行：
    python tests/test_endpoints.py
"""

from __future__ import annotations

import asyncio
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from fastapi import HTTPException  # noqa: E402

from app import usage as usage_mod  # noqa: E402
from app.models import ev_heartbeat, ev_text  # noqa: E402
from app.routes import chat as chat_routes  # noqa: E402
from app.routes import stats as stats_routes  # noqa: E402
from app.session.manager import session_manager  # noqa: E402

PASS, FAIL = [], []


def check(name: str, cond: bool, extra: str = "") -> None:
    if cond:
        PASS.append(name)
        print(f"  PASS  {name}")
    else:
        FAIL.append(f"{name} {extra}")
        print(f"  FAIL  {name} {extra}")


def make_session(sid: str, root: str):
    """新建一个测试会话（SessionManager 需要一个 event loop）。"""
    loop = asyncio.new_event_loop()
    session_manager.set_loop(loop)
    s = session_manager.get_or_create(sid)
    s.workspace_root = root
    s.project_path = root
    s.provider_id = "deepseek"
    s.model = "deepseek-chat"
    s.base_url = ""
    s.api_key = ""
    return s


def test_usage_and_cost() -> None:
    print("\n[1] 用量统计与成本")
    s = make_session("t_usage", tempfile.mkdtemp())
    s.set_model("deepseek-chat")
    s.event_log.clear()

    s.record_usage(input_tokens=1000, output_tokens=500, real=True)
    snap = s.usage.snapshot()
    check("真实用量累计正确", snap.input_tokens == 1000 and snap.output_tokens == 500, str(snap.to_dict()))
    check("total = in + out", snap.total_tokens == 1500)
    check("real=True -> estimated=False", snap.estimated is False)
    check("成本 > 0（已收录模型）", snap.estimated_cost_usd > 0, f"cost={snap.estimated_cost_usd}")

    # 再次累加
    s.record_usage(input_tokens=1000, output_tokens=500, real=True)
    check("二次累加", s.usage.snapshot().input_tokens == 2000)

    # cost_update 事件已下发
    cost_events = [e for e in s.event_log if e.get("type") == "cost_update"]
    check("下发 cost_update 事件", len(cost_events) >= 1, f"got {len(cost_events)}")

    # 未收录/本地模型成本为 0（不杜撰）
    check("本地 ollama 成本为 0",
          usage_mod.estimate_cost_usd("qwen2.5:latest", 1_000_000, 1_000_000) == 0.0)
    check("未收录模型成本为 0",
          usage_mod.estimate_cost_usd("some-unknown-model", 1_000_000, 1_000_000) == 0.0)

    # 估算态
    s2 = make_session("t_usage_est", tempfile.mkdtemp())
    s2.set_model("deepseek-chat")
    s2.record_usage(input_tokens=10, output_tokens=5, real=False)
    check("real=False -> estimated=True", s2.usage.snapshot().estimated is True)


def test_replay_and_thoughts() -> None:
    print("\n[2] 事件回放 / 思考记录 / 工具历史")
    s = make_session("t_replay", tempfile.mkdtemp())
    s.event_log.clear()

    s.publish(ev_text("hello"))
    s.publish(ev_heartbeat("run"))
    events = s.get_replay_events()
    types = [e.get("type") for e in events]
    check("文本事件入回放", "text" in types)
    check("心跳被排除出回放", "heartbeat" not in types, f"types={types}")

    s.add_thought({"content": "思考1", "phase": "plan"})
    s.add_thought({"content": "思考2", "phase": "plan"})
    check("思考记录 2 条", len(s.get_thoughts()) == 2)
    n = s.hide_thoughts()
    check("hide 后可见为 0", len(s.get_thoughts()) == 0 and n == 2)
    check("includeHidden 仍可见", len(s.get_thoughts(include_hidden=True)) == 2)

    s.add_tool_history({"toolCallId": "tc_1", "toolName": "read_file", "params": {"path": "a.py"}})
    check("工具历史可定位", s.find_tool_call("tc_1") is not None)
    check("未知 id 返回 None", s.find_tool_call("nope") is None)


def test_apply_diff() -> None:
    print("\n[3] apply-diff 写入与路径防护")
    root = tempfile.mkdtemp()
    s = make_session("t_diff", root)
    s.event_log.clear()

    # 正常写入（含子目录）
    body = {"sessionId": "t_diff", "path": "sub/demo.txt", "newContent": "hello world"}
    res = chat_routes.apply_diff(body)
    written = Path(root) / "sub" / "demo.txt"
    check("文件真实写入", written.exists() and written.read_text(encoding="utf-8") == "hello world")
    check("返回 ok 与长度", res.get("ok") is True and res.get("length") == len("hello world"))
    check("广播 file_changed", any(e.get("type") == "file_changed" for e in s.event_log))

    # 路径穿越必须被拒绝
    rejected = False
    try:
        chat_routes.apply_diff({"sessionId": "t_diff", "path": "../evil.txt", "newContent": "x"})
    except HTTPException as e:
        rejected = e.status_code == 403
    check("路径穿越被 403 拒绝", rejected)
    check("越界文件未落盘", not (Path(root).parent / "evil.txt").exists())


def test_stats_aggregation() -> None:
    print("\n[4] /api/stats 汇总与过滤")
    s1 = make_session("t_stats_a", "/tmp/a")
    s1.set_model("deepseek-chat")
    s1.record_usage(100, 50, real=True)
    s2 = make_session("t_stats_b", "/tmp/b")
    s2.set_model("qwen-plus")
    s2.record_usage(200, 100, real=True)

    out = stats_routes.get_stats(session_id="")
    rows = out["rows"]
    ids = {r["sessionId"] for r in rows}
    check("汇总包含两个会话", {"t_stats_a", "t_stats_b"} <= ids, f"rows={len(rows)}")
    check("totals 累计正确", out["totals"]["inputTokens"] >= 300 and out["totals"]["outputTokens"] >= 150,
          str(out["totals"]))
    check("totals 有成本", out["totals"]["estimatedCostUsd"] > 0)

    one = stats_routes.get_stats(session_id="t_stats_a")
    check("按 sessionId 过滤", len(one["rows"]) == 1 and one["rows"][0]["sessionId"] == "t_stats_a")

    empty = stats_routes.get_stats(session_id="__not_exist__")
    check("不存在会话返回空 rows", empty["rows"] == [])


def test_semantic_search_degrades() -> None:
    print("\n[5] semantic-search 优雅降级")
    s = make_session("t_search", tempfile.mkdtemp())
    r = chat_routes.semantic_search(session_id="t_search", q="hello")
    check("无 embedding 时 degraded=True", r.get("degraded") is True)
    check("降级带原因说明", bool(r.get("reason")), str(r.get("reason")))
    r2 = chat_routes.semantic_search(session_id="", q="hello")
    check("缺 sessionId 也安全降级", r2.get("degraded") is True)


def main() -> int:
    test_usage_and_cost()
    test_replay_and_thoughts()
    test_apply_diff()
    test_stats_aggregation()
    test_semantic_search_degrades()
    print(f"\n==== 通过 {len(PASS)} / 失败 {len(FAIL)} ====")
    if FAIL:
        for f in FAIL:
            print("  FAILED:", f)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
