"""离线自测：deepagents 原生任务规划中间件（TodoListMiddleware）可真实挂载。

不发起任何网络请求（ChatOpenAI 构造期不校验 key）：
    python tests/test_engine_middleware.py
"""

from __future__ import annotations

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from deepagents import create_deep_agent  # noqa: E402

from app.agent.engine import SYSTEM_PROMPT, build_model  # noqa: E402
from app.agent.tools import RunContext, make_tools  # noqa: E402
from app.config import ProviderConfig  # noqa: E402

PASS, FAIL = [], []


def check(name: str, cond: bool, extra: str = "") -> None:
    if cond:
        PASS.append(name)
        print(f"  PASS  {name}")
    else:
        FAIL.append(f"{name} {extra}")
        print(f"  FAIL  {name} {extra}")


class DummySession:
    """最小会话桩：工具构造期只需要 publish/register_interrupt/trust_grants。"""

    def __init__(self):
        self.trust_grants = {}
        self.events = []

    def publish(self, event):
        self.events.append(event)

    def register_interrupt(self, *a, **k):
        return None


def build(middleware):
    sess = DummySession()
    ctx = RunContext(session=sess, workspace_root=str(Path(__file__).resolve().parents[1]),
                     permission_preset="balanced", tool_timeout=5, trust_grants={}, skills_dirs=[])
    provider = ProviderConfig(id="deepseek", name="", baseURL="https://api.deepseek.com/v1",
                              apiKey="dummy-key-not-used", model="deepseek-chat")
    return create_deep_agent(
        model=build_model(provider),
        tools=make_tools(ctx),
        system_prompt=SYSTEM_PROMPT,
        middleware=middleware,
    )


def main() -> int:
    print("\n[1] TodoListMiddleware 可导入（正确路径是 langchain.agents.middleware）")
    try:
        from langchain.agents.middleware import TodoListMiddleware  # noqa: F401

        check("langchain.agents.middleware.TodoListMiddleware 可导入", True)
    except Exception as e:  # noqa: BLE001
        check("langchain.agents.middleware.TodoListMiddleware 可导入", False, str(e))
        return 1

    print("\n[2] 基线：不挂中间件也能构建")
    try:
        agent0 = build([])
        check("基线 agent 构建成功", agent0 is not None)
    except Exception as e:  # noqa: BLE001
        check("基线 agent 构建成功", False, f"{type(e).__name__}: {e}")
        return 1

    print("\n[3] 挂载 TodoListMiddleware 后应出现原生 write_todos 工具")
    from langchain.agents.middleware import TodoListMiddleware

    try:
        agent1 = build([TodoListMiddleware()])
        check("带中间件 agent 构建成功", agent1 is not None)
    except Exception as e:  # noqa: BLE001
        check("带中间件 agent 构建成功", False, f"{type(e).__name__}: {e}")
        return 1

    # 取出 agent 暴露的工具名
    names = set()
    try:
        for t in agent1.get_graph().nodes.values():
            pass
    except Exception:
        pass
    try:
        tools = agent1.get_graph().nodes
        # 从工具节点名推断
        names = {n for n in tools}
    except Exception:
        names = set()

    graph_names = " ".join(sorted(names))
    has_write_todos = "write_todos" in graph_names or "TodoListMiddleware" in graph_names
    check("graph 中出现 write_todos/TodoList 相关节点", has_write_todos, graph_names[:300])

    print("\n[4] 引擎降级路径：middleware 不受支持时不应抛异常（由 engine 的 try/except 保证）")
    # engine.build_agent 内已用 try/except 包裹 import 与 append，这里仅确认代码路径存在
    src = Path(sys.path[0], "app", "agent", "engine.py").read_text(encoding="utf-8")
    check("engine 含 nativeTaskPlanning 分支", "nativeTaskPlanning" in src)
    check("engine 含 TodoListMiddleware 导入", "TodoListMiddleware" in src)
    check("engine 降级为静默 pass", "pass  # 版本不兼容时静默降级" in src)

    print(f"\n==== 通过 {len(PASS)} / 失败 {len(FAIL)} ====")
    if FAIL:
        for f in FAIL:
            print("  FAILED:", f)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
