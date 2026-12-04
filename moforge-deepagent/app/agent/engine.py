"""引擎层：用 deepagents 组装 agent（模型 + 工具 + 系统提示 + 技能 + 长期记忆）。"""

from __future__ import annotations

import os
from pathlib import Path

from langchain_openai import ChatOpenAI

from app.agent.tools import RunContext, make_tools
from app.config import load_config, resolve_skills_sources

SYSTEM_PROMPT = """你是一个「类 Claude Code」的本地 AI 编程助手，运行在用户指定的工作目录内。

工作准则：
1. 所有文件操作都限定在给定工作目录内，绝不访问目录之外。
2. 先理解再修改：改动前用 read_file / list_dir / glob_files / grep_files 摸清结构与上下文。
3. 小步改动、可回滚；多文件改动前先给出简洁计划。
4. 写文件用 write_file，局部修改用 edit_file，执行命令用 run_command。
5. 不主动执行 git commit / git push 等写仓库操作，除非用户明确要求。
6. 用中文回复用户；代码注释与项目现有风格保持一致。
7. 遇到不确定或高风险操作，停下向用户说明并请求确认。
8. 当你要判断「是否适合套用某个已加载的技能」时，用 read_file 读取该技能 SKILL.md 的完整说明再照做。
"""


def build_model(provider) -> object:
    """根据 provider 构建 langchain 模型对象。

    deepseek / 通义 / ollama 都是 OpenAI 兼容端点，统一用 ChatOpenAI + base_url。
    若没有 baseURL，则退回 deepagents 的模型字符串（如 'ollama:...'）。
    """
    model_name = provider.model or "deepseek-chat"
    if provider.baseURL:
        api_key = provider.apiKey or "x"
        return ChatOpenAI(
            model=model_name,
            base_url=provider.baseURL,
            api_key=api_key,
            temperature=0,
            max_retries=2,
        )
    return model_name  # 退回 deepagents 原生模型字符串


def _collect_memory_files(workspace_root: str) -> list[str]:
    cands = [
        os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "AGENTS.md")),
        os.path.join(workspace_root, "AGENTS.md"),
    ]
    return [c for c in cands if os.path.exists(c)]


def _build_skills_middleware(skills_dirs: list[str], fallback_root: str):
    """构造 SkillsMiddleware，从真实文件系统加载 SKILL.md（渐进式披露）。

    关键：deepagents 默认的 StateBackend 是内存态，无法从磁盘加载技能；
    这里自带一个 FilesystemBackend（virtual_mode=False，仅对传入的绝对源路径做 ls/download），
    与 agent 主 backend（StateBackend）解耦——避免把内置文件工具切到真实文件系统而绕过自研 HITL。
    """
    from deepagents.backends.filesystem import FilesystemBackend
    from deepagents.middleware.skills import SkillsMiddleware

    if not skills_dirs:
        return None
    backend = FilesystemBackend(root_dir=fallback_root, virtual_mode=False)
    return SkillsMiddleware(backend=backend, sources=skills_dirs)


def build_agent(ctx: RunContext, provider, max_turns: int = 30):
    """构建 deepagents agent。skills / memory 不可用时自动降级（不影响主流程）。"""
    from deepagents import create_deep_agent

    # 解析技能源目录，并下放到工具层（read_file 需能读取技能目录外的 SKILL.md）
    cfg = load_config()
    skills_dirs = resolve_skills_sources(cfg)
    ctx.skills_dirs = skills_dirs

    tools = make_tools(ctx)
    model = build_model(provider)
    kwargs: dict = {
        "model": model,
        "tools": tools,
        "system_prompt": SYSTEM_PROMPT,
        "middleware": [],
    }
    mem = _collect_memory_files(ctx.workspace_root)
    if mem:
        kwargs["memory"] = mem

    # 技能中间件（独立 FilesystemBackend 加载真实 SKILL.md）
    skills_mw = _build_skills_middleware(skills_dirs, ctx.workspace_root)
    if skills_mw is not None:
        kwargs["middleware"].append(skills_mw)

    # deepagents 原生任务规划（自 v0.7 起为 opt-in）：启用后模型获得 write_todos 工具，
    # 可自行拆解/跟踪待办。UI 的 task_plan/task_step 事件仍由 planning.py 统一产出，
    # 避免与原生 todos 重复下发或解析流式半截 JSON。
    if getattr(cfg, "nativeTaskPlanning", False):
        try:
            from langchain.agents.middleware import TodoListMiddleware

            kwargs["middleware"].append(TodoListMiddleware())
        except Exception:  # noqa: BLE001
            pass  # 版本不兼容时静默降级，不影响主流程

    try:
        return create_deep_agent(**kwargs)
    except TypeError:
        # 个别版本不接受 memory / system_prompt / middleware 命名，去掉后重试
        kwargs.pop("memory", None)
        kwargs.pop("middleware", None)
        return create_deep_agent(**{k: v for k, v in kwargs.items() if k in ("model", "tools", "system_prompt")})
