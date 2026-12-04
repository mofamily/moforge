"""离线自测：长期记忆（AGENTS.md 解析 / 追加 / 清空 / 显式记住回写）。

用临时文件隔离，绝不改动真实 AGENTS.md：
    python tests/test_memory.py
"""

from __future__ import annotations

import os
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

PASS, FAIL = [], []


def check(name: str, cond: bool, extra: str = "") -> None:
    if cond:
        PASS.append(name)
        print(f"  PASS  {name}")
    else:
        FAIL.append(f"{name} {extra}")
        print(f"  FAIL  {name} {extra}")


def setup_temp_agents(content: str = ""):
    """把 AGENTS_MD_PATH 指向临时文件，确保测试隔离。"""
    fd, path = tempfile.mkstemp(suffix=".md", prefix="AGENTS_")
    os.close(fd)
    Path(path).write_text(content, encoding="utf-8")
    os.environ["AGENTS_MD_PATH"] = path
    return Path(path)


def main() -> int:
    print("\n[1] 解析 AGENTS.md")
    p = setup_temp_agents(
        "# 记忆\n\n"
        "## 用户偏好\n"
        "- 用中文回复\n"
        "- 代码要写注释\n\n"
        "## 项目约定\n"
        "- Java 版本 21\n"
    )
    from app import memory_store as ms

    entries = ms.list_entries()
    check("解析出 3 条", len(entries) == 3, f"got {len(entries)}")
    cats = {e["category"] for e in entries}
    check("分组正确", cats == {"用户偏好", "项目约定"}, str(cats))
    check("内容正确", any(e["content"] == "用中文回复" for e in entries))
    check("id 稳定", ms.entry_id("用户偏好", "用中文回复") == ms.entry_id("用户偏好", "用中文回复"))

    print("\n[2] 追加记忆")
    ms.append_entry("提交前先跑测试", "项目约定")
    e2 = ms.list_entries()
    check("追加后 4 条", len(e2) == 4)
    proj = [e for e in e2 if e["category"] == "项目约定"]
    check("追加到正确分组", any(e["content"] == "提交前先跑测试" for e in proj), str(proj))

    ms.append_entry("新分组条目", "新分组")
    e3 = ms.list_entries()
    check("自动新建分组", any(e["category"] == "新分组" for e in e3))
    check("新分组内容存在", any(e["content"] == "新分组条目" for e in e3))
    check("分组标题已写入", "## 新分组" in p.read_text(encoding="utf-8"))

    print("\n[3] 清空与备份")
    removed = ms.clear_entries(backup=True)
    check("清空条数正确", removed == 5, f"removed={removed}")
    check("清空后无条目", ms.list_entries() == [])
    check("保留分组标题", "## 用户偏好" in p.read_text(encoding="utf-8"))
    check("生成 .bak 备份", Path(str(p) + ".bak").exists())

    print("\n[4] 显式「记住」抽取（保守）")
    check("识别 记住：", ms.extract_remember("记住：以后代码都要写中文注释") == ["以后代码都要写中文注释"],
          str(ms.extract_remember("记住：以后代码都要写中文注释")))
    check("识别 请记住：", len(ms.extract_remember("请记住：用 pnpm 不用 npm")) == 1)
    check("普通对话不抽取", ms.extract_remember("帮我写一个函数") == [],
          str(ms.extract_remember("帮我写一个函数")))
    check("空输入安全", ms.extract_remember("") == [])

    print("\n[5] 自动回写 maybe_writeback")
    p2 = setup_temp_agents("## 长期记忆\n")
    os.environ["AGENTS_MD_PATH"] = str(p2)
    w = ms.maybe_writeback("帮我重构这个函数")
    check("无显式记住 -> 不写", w == [], str(w))
    w2 = ms.maybe_writeback("记住：回答用中文")
    check("显式记住 -> 写入 1 条", len(w2) == 1, str(w2))
    check("内容正确", w2 and w2[0]["content"] == "回答用中文", str(w2))
    w3 = ms.maybe_writeback("记住：回答用中文")
    check("重复内容不重复写", w3 == [], str(w3))

    print(f"\n==== 通过 {len(PASS)} / 失败 {len(FAIL)} ====")
    if FAIL:
        for f in FAIL:
            print("  FAILED:", f)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
