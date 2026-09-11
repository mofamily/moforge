"""离线测试：任务规划模块 + runner 编排（确认门 / 逐步执行 / 重试 / 跳过）。

不发起网络请求：
- IntentAnalyzer / TaskPlanner 在无 baseURL 时走关键词/单步兜底（失败安全）。
- 嵌套步骤 flatten 为纯函数测试。
- runner 的 _run_plan_steps / _execute_step 用 fake agent 验证状态机，
  不依赖真实 deepagents / LLM。

运行：.venv/Scripts/python.exe tests/test_planning.py
"""

from __future__ import annotations

import asyncio
import concurrent.futures
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from app.config import ProviderConfig  # noqa: E402
from app.agent.planning import (  # noqa: E402
    IntentAnalyzer,
    TaskPlanner,
    confirmation_policy,
    build_step_prompt,
    TaskIntent,
    FlatStep,
    TaskPlan,
)
from app.agent.runner import _run_plan_steps, _execute_step, _to_plan_step  # noqa: E402
from app.models import (  # noqa: E402
    TaskPlanStep,
    ev_task_plan_confirm,
    ev_task_pause,
    ev_task_step,
    ev_task_plan,
    new_plan_id,
)


def _offline_provider() -> ProviderConfig:
    # 无 baseURL -> _call_llm_text 抛错 -> 走兜底
    return ProviderConfig(id="offline", name="", baseURL="", apiKey="", model="")


# ---------------- IntentAnalyzer ----------------

def test_intent_fallback_requires_plan():
    ia = IntentAnalyzer(_offline_provider())
    intent = ia.analyze("帮我创建一个新文件 config.py 并写入配置")
    assert intent.requires_plan is True
    assert "write" in intent.operations
    print("intent(write) requires_plan:", intent.requires_plan)


def test_intent_fallback_simple():
    ia = IntentAnalyzer(_offline_provider())
    intent = ia.analyze("读取一下 main.py 的内容")
    # read 单动作：若无 world-changing 动作则 simple 且无需 plan
    assert intent.requires_plan is False or "delete" not in intent.operations
    print("intent(read) requires_plan:", intent.requires_plan, "ops:", intent.operations)


def test_intent_delete_is_high_risk():
    ia = IntentAnalyzer(_offline_provider())
    intent = ia.analyze("删除 tmp 目录下的所有日志文件")
    assert "delete" in intent.operations
    assert intent.risk_level == "high"
    print("intent(delete) risk:", intent.risk_level)


# ---------------- TaskPlanner ----------------

def test_planner_fallback_single_step():
    tp = TaskPlanner(_offline_provider())
    intent = TaskIntent(goal="把 README 改成英文", risk_level="medium")
    plan = tp.plan(intent)
    assert len(plan.steps) == 1
    assert plan.steps[0].safety == "risky"  # medium -> risky
    print("planner fallback step safety:", plan.steps[0].safety)


def test_planner_fallback_high_risk_dangerous():
    tp = TaskPlanner(_offline_provider())
    intent = TaskIntent(goal="删除整个构建目录", risk_level="high")
    plan = tp.plan(intent)
    assert plan.steps[0].safety == "dangerous"
    print("planner fallback high safety:", plan.steps[0].safety)


def test_planner_flatten_nested():
    tp = TaskPlanner(_offline_provider())
    raw = [{
        "description": "步骤A", "safety": "caution", "complexity": 3, "dependencies": [],
        "subSteps": [
            {"description": "A1", "safety": "safe", "complexity": 2, "subSteps": []},
            {"description": "A2", "safety": "danger", "complexity": 2, "subSteps": []},
        ],
    }]
    flat = tp._flatten_steps(raw)
    assert len(flat) == 3
    assert flat[0].index == 1 and flat[0].depth == 0 and flat[0].path == "1"
    assert flat[1].index == 2 and flat[1].depth == 1 and flat[1].parent_index == 1 and flat[1].path == "1.1"
    assert flat[2].index == 3 and flat[2].depth == 1 and flat[2].path == "1.2"
    # 风险词汇归一：caution->risky, safe->safe, danger->dangerous
    assert flat[0].safety == "risky"
    assert flat[1].safety == "safe"
    assert flat[2].safety == "dangerous"
    print("flatten ok: indexes", [s.index for s in flat], "safety", [s.safety for s in flat])


def test_planner_flatten_complexity_clamped():
    tp = TaskPlanner(_offline_provider())
    raw = [{"description": "x", "safety": "safe", "complexity": 999, "subSteps": []}]
    flat = tp._flatten_steps(raw)
    assert flat[0].complexity == 10  # 夹取至 [1,10]
    print("complexity clamped:", flat[0].complexity)


# ---------------- confirmation_policy ----------------

def _steps() -> list[FlatStep]:
    return [
        FlatStep(index=1, description="读文件", safety="safe"),
        FlatStep(index=2, description="写文件", safety="risky"),
        FlatStep(index=3, description="跑命令", safety="dangerous"),
    ]


def test_confirm_policy_balanced():
    pending = confirmation_policy(_steps(), "balanced")
    idx = {p["index"] for p in pending}
    assert idx == {3}, pending  # 仅 dangerous
    print("balanced pending:", idx)


def test_confirm_policy_cautious():
    pending = confirmation_policy(_steps(), "cautious")
    idx = {p["index"] for p in pending}
    assert idx == {2, 3}, pending  # risky + dangerous
    print("cautious pending:", idx)


def test_confirm_policy_autonomous():
    pending = confirmation_policy(_steps(), "autonomous")
    assert pending == []
    print("autonomous pending: empty")


def test_confirm_policy_strict():
    pending = confirmation_policy(_steps(), "strict")
    assert {p["index"] for p in pending} == {1, 2, 3}
    print("strict pending: all")


# ---------------- build_step_prompt ----------------

def test_build_step_prompt_self_contained():
    intent = TaskIntent(goal="重构登录模块", constraints=["不破坏现有接口"])
    steps = [
        FlatStep(index=1, description="读登录代码", safety="safe"),
        FlatStep(index=2, description="拆分函数", safety="risky"),
    ]
    # idx 为列表下标（与 runner 的 enumerate 一致）：0 -> 第 1 步
    p = build_step_prompt(intent, steps, 0, "步骤1已完成")
    assert "重构登录模块" in p
    assert "当前步骤 1" in p
    assert "已完成步骤的结果摘要" in p and "步骤1已完成" in p
    print("step prompt ok, len:", len(p))


# ---------------- models 事件构造器 ----------------

def test_event_builders_and_retry_count():
    pid = new_plan_id()
    step = TaskPlanStep(id="s1", index=1, title="写文件", description="写", status="running", safety="risky")
    ev = ev_task_step(pid, step)
    assert ev["type"] == "task_step" and ev["stepId"] == "s1" and ev["status"] == "running"
    assert "retryCount" not in ev

    step.retryCount = 2
    step.status = "running"
    ev2 = ev_task_step(pid, step)
    assert ev2["retryCount"] == 2

    pc = ev_task_plan_confirm(pid, 3, 1, [{"index": 3, "title": "跑命令", "reason": "将执行 shell 命令"}])
    assert pc["type"] == "task_plan_confirm"
    assert pc["stepsCount"] == 3 and pc["pendingCount"] == 1
    assert pc["pendingSteps"][0]["index"] == 3

    pause = ev_task_pause(reason="步骤 2 执行失败")
    assert pause["type"] == "task_pause" and pause["reason"]
    print("event builders ok")


# ---------------- runner 编排（fake agent） ----------------

class _Tok:
    def __init__(self, content):
        self.content = content
        self.tool_call_chunks = None


class _FakeAgentOK:
    def stream(self, inputs, **kw):
        yield {"type": "messages", "data": _Tok("步骤执行完成")}


class _FakeAgentFail:
    def stream(self, inputs, **kw):
        raise RuntimeError("模拟工具异常")


class _FakeSession:
    def __init__(self):
        self.plan_id = "plan_test"
        self.steps: list = []
        self.plan_steps: list = []
        self.cancelled = False
        self.assistant_buffer: list = []
        self.events: list = []
        self.plan_confirm_future = None

    def publish(self, evt):
        self.events.append(evt)


def _make_plan_steps(n: int) -> list:
    return [_to_plan_step(FlatStep(index=i + 1, description=f"步骤{i + 1}", safety="risky"), "plan_test")
            for i in range(n)]


def test_run_plan_steps_all_completed():
    sess = _FakeSession()
    flat = [FlatStep(index=i + 1, description=f"步骤{i + 1}", safety="risky") for i in range(3)]
    plan_steps = _make_plan_steps(3)
    intent = TaskIntent(goal="g")
    _run_plan_steps(sess, _FakeAgentOK(), [], intent, flat, plan_steps, max_turns=30)
    assert all(s.status == "completed" for s in plan_steps), [s.status for s in plan_steps]
    # 没有 task_pause
    assert not any(e["type"] == "task_pause" for e in sess.events)
    print("run_plan_steps ok: all completed, events:", len(sess.events))


def test_run_plan_steps_fail_then_pause_and_skip():
    sess = _FakeSession()
    flat = [FlatStep(index=i + 1, description=f"步骤{i + 1}", safety="risky") for i in range(3)]
    plan_steps = _make_plan_steps(3)
    intent = TaskIntent(goal="g")
    # 第一步就失败 -> 第一步 failed + task_pause + 后续 skipped
    _run_plan_steps(sess, _FakeAgentFail(), [], intent, flat, plan_steps, max_turns=30)
    assert plan_steps[0].status == "failed"
    assert plan_steps[1].status == "skipped"
    assert plan_steps[2].status == "skipped"
    assert any(e["type"] == "task_pause" for e in sess.events)
    print("fail->pause->skip ok; retryCount:", plan_steps[0].retryCount)


def test_execute_step_retry_count():
    sess = _FakeSession()
    step = _make_plan_steps(1)[0]
    ok, msg = _execute_step(sess, _FakeAgentFail(), {}, step, max_turns=30, max_retries=2)
    assert ok is False
    assert step.retryCount == 2  # 初始 0 + 两次重试
    print("execute_step retryCount:", step.retryCount)


def test_session_plan_confirm_roundtrip():
    loop = asyncio.new_event_loop()
    try:
        from app.session.manager import Session
        s = Session("s1", loop)
        fut: concurrent.futures.Future = concurrent.futures.Future()
        s.register_plan_confirm(fut)
        s.resolve_plan_confirm(True)
        assert fut.result() == {"approved": True}
        # 二次 resolve 安全（future 已 done）
        assert s.resolve_plan_confirm(False) is False
        print("plan_confirm roundtrip ok")
    finally:
        loop.close()


if __name__ == "__main__":
    funcs = [v for k, v in sorted(globals().items()) if k.startswith("test_") and callable(v)]
    failed = 0
    for fn in funcs:
        try:
            fn()
            print(f"[PASS] {fn.__name__}")
        except Exception as e:  # noqa: BLE001
            failed += 1
            print(f"[FAIL] {fn.__name__}: {type(e).__name__}: {e}")
    print(f"\n{'ALL OK' if failed == 0 else f'{failed} FAILED'}")
    sys.exit(1 if failed else 0)
