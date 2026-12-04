"""运行器：在线程中跑 deepagents，把流式事件映射为前端 WS 协议。

关键点：
- agent.stream 是同步迭代器，放在独立线程里跑，避免阻塞 asyncio 事件循环。
- 文本/工具事件通过 session.publish 线程安全地推到 WS。
- 工具内的 HITL 审批会阻塞该线程，直到 WS 客户端回传 interrupt_result。
- 计划级确认门（task_plan_confirm）同样用 Future 阻塞，直到 WS 回传 plan_confirm_result。
- 防御性处理 deepagents v2 流式 chunk 形状（兼容 (ns, chunk) 元组与 dict 两种形态）。

任务规划（⑤，对齐 TS core IntentAnalyzer→TaskPlanner→executePlan）：
1. 意图分析：LLM 抽取 requiresPlan；简单任务→单次流直跑；复杂任务→先规划。
2. 计划确认门：risky/dangerous 步骤按 permission_preset 触发阻塞式 task_plan_confirm。
3. 逐步执行：每个计划步骤跑一次聚焦 ReAct 子循环（自包含 prompt，携带整体计划
   + 已完成步骤结果摘要）；失败可重试（默认 2 次），仍失败则 task_pause + 跳过剩余。
注：deepagents 默认无 checkpointer，跨 .stream 调用不持久化消息，故每步以自包含
prompt 携带上下文，确保连续性与可解释性（mirror TS 多步 ReAct 语义）。
"""

from __future__ import annotations

import concurrent.futures
import threading
import traceback
from typing import Any

from app.agent.engine import RunContext, build_agent
from app.agent.context import build_input_messages, estimate_tokens, group_into_turns
from app.agent.planning import (
    IntentAnalyzer,
    TaskPlanner,
    complexity_to_enum,
    confirmation_policy,
    build_step_prompt,
)
from app.agent.tools import TOOL_RISK
from app import memory_store
from app.agent import rag as rag_mod
from app.config import ProviderConfig, get_provider, load_config, model_supports_vision, resolve_embedding_model
from app.models import (
    ChatMessage, TaskPlanStep, TaskSummary,
    ev_context_hint, ev_context_usage, ev_done, ev_error, ev_progress, ev_task_done,
    ev_task_pause, ev_task_plan, ev_task_plan_confirm, ev_task_simple, ev_task_step, ev_text,
    ev_thinking, ev_tool_end, ev_tool_start,
    new_plan_id, new_step_id, new_tool_call_id,
)
from app.session.manager import Session


def _build_provider(chat_config: dict) -> ProviderConfig:
    pid = chat_config.get("providerId", "deepseek") or "deepseek"
    provider = ProviderConfig(
        id=pid,
        name="",
        baseURL=chat_config.get("baseURL", "") or "",
        apiKey=chat_config.get("apiKey", "") or "",
        model=chat_config.get("model", "") or "",
    )
    if not provider.baseURL or not provider.apiKey:
        cfg = load_config()
        sp = get_provider(cfg, pid)
        if sp:
            provider.baseURL = provider.baseURL or sp.baseURL
            provider.apiKey = provider.apiKey or sp.apiKey
            provider.model = provider.model or sp.model
            provider.supportsVision = sp.supportsVision
            provider.embeddingModel = sp.embeddingModel
    if not provider.model:
        provider.model = "deepseek-chat"
    return provider


def start_run(session: Session, user_message: str, chat_config: dict, image_urls: list[str] | None = None) -> None:
    """在后台线程启动 agent 运行（/api/chat/send 调用后立即返回）。"""
    if image_urls is None:
        image_urls = []
    t = threading.Thread(
        target=_run_agent, args=(session, user_message, chat_config, image_urls), daemon=True
    )
    t.start()


def _run_agent(session: Session, user_message: str, chat_config: dict, image_urls: list[str] | None = None) -> None:
    session.running = True
    session.cancelled = False
    session.plan_id = new_plan_id()
    session.steps = []
    session.plan_steps = []
    session.tool_calls = []
    session._tool_step = {}  # tool_call_id -> TaskPlanStep
    if image_urls is None:
        image_urls = []

    preset = chat_config.get("permissionPreset", "balanced") or "balanced"
    tool_timeout = int(chat_config.get("toolTimeout", 120) or 120)
    project_path = chat_config.get("projectPath", "") or session.workspace_root
    session.workspace_root = project_path
    session.project_path = project_path

    ctx = RunContext(
        session=session,
        workspace_root=project_path,
        permission_preset=preset,
        tool_timeout=tool_timeout,
        trust_grants=session.trust_grants,
    )
    provider = _build_provider(chat_config)
    # 记录本轮 provider 到 session，供 RAG 工具复用同一 embedding 端点
    session.provider_id = provider.id
    session.model = provider.model
    session.base_url = provider.baseURL
    session.api_key = provider.apiKey
    session.set_model(provider.model)  # 成本统计需要知道本轮模型

    # 多模态能力校验：带图但模型不支持 -> 立即终止，明确告知用户（不发起任何模型调用）
    if image_urls and not model_supports_vision(provider.id, provider.model, provider.supportsVision):
        session.publish(ev_error(
            f"当前模型（{provider.model}）不支持图片输入。"
            f"请切换到支持多模态的模型（如通义 qwen-max），或移除图片后重试。"
        ))
        session.publish(ev_done(cancelled=False))
        session.running = False
        return

    max_turns = int(chat_config.get("maxTurns", 30) or 30)
    usage = None  # ContextUsage，供 finally 里做用量兜底统计
    memory_auto_writeback = False  # 是否开启跨会话长期记忆自动回写

    # 单次读取配置缓存（避免热点路径反复读盘；后续 window/rag/规划开关统一用 cfg）
    cfg = load_config()
    memory_auto_writeback = bool(getattr(cfg, "memoryAutoWriteback", False))

    # 上下文窗口：最近 N 轮原样，更早的压缩（阈值可配，默认 50）
    window = int(chat_config.get("contextWindowTurns") or cfg.contextWindowTurns or 50)

    try:
        agent = build_agent(ctx, provider, max_turns=max_turns)
        session.publish(ev_thinking("plan", "正在分析需求…"))
        session.publish(ev_progress("plan", "⏳ 正在分析需求…"))

        # 构建带上下文窗口的 messages（当前用户消息已在 session.messages 末尾）
        all_msgs = session.get_messages()
        prior = all_msgs[:-1] if all_msgs else []
        prior_turns = group_into_turns(prior)
        input_messages, usage = build_input_messages(
            prior_turns, user_message, image_urls, window, current_question=user_message,
        )
        # 下发上下文提示与用量（前端 context_hint / context_usage）
        session.publish(ev_context_hint(
            label=f"上下文窗口：最近 {min(window, len(prior_turns))} 轮原样"
                  + (f"，更早 {usage.compressed_turns} 轮已压缩" if usage.compressed_turns else ""),
            turn_count=len(prior_turns),
            key_fact_count=usage.compressed_turns,
        ))
        session.publish(ev_context_usage(
            history_tokens=usage.history_tokens,
            context_tokens=usage.context_tokens,
            total_tokens=usage.total_tokens,
            retrieved_turns=usage.retained_turns,
            topics=usage.topics,
        ))

        # RAG 自动注入（mirror Java：把检索召回作为参考知识前置注入，离线隐私优先）
        if cfg.ragEnabled:
            try:
                ep = ProviderConfig(
                    id=provider.id, name=provider.name, baseURL=provider.baseURL,
                    apiKey=provider.apiKey, model=provider.model,
                    embeddingModel=resolve_embedding_model(provider),
                )
                if ep.embeddingModel:
                    hits = rag_mod.retrieve(project_path, ep, user_message, top_k=5)
                    if hits:
                        rag_text = "\n\n".join(f"[{h['source']}]\n{h['content']}" for h in hits)
                        input_messages.insert(0, {
                            "role": "user",
                            "content": f"[参考知识（RAG 召回 {len(hits)} 条，仅供参考答案，不代表当前目录状态）]\n{rag_text}",
                        })
                        usage.retrieved_turns = len(hits)
                        added = estimate_tokens(rag_text)
                        usage.history_tokens += added
                        usage.total_tokens = usage.history_tokens + usage.context_tokens
                        session.publish(ev_context_usage(
                            history_tokens=usage.history_tokens,
                            context_tokens=usage.context_tokens,
                            total_tokens=usage.total_tokens,
                            retrieved_turns=usage.retrieved_turns,
                            topics=usage.topics,
                        ))
            except Exception:
                pass

        # ===== 意图分析（⑤ 任务规划入口）=====
        plan_enabled = bool(getattr(cfg, "taskPlanningEnabled", True))
        prior_dump = [m.model_dump() for m in prior] if prior else []
        intent = IntentAnalyzer(provider).analyze(user_message, prior_dump)
        session.publish(ev_thinking(
            "plan",
            f"意图识别：{'需规划' if intent.requires_plan else '简单任务'}"
            f"（复杂度 {intent.complexity}，风险 {intent.risk_level}）",
        ))

        if (not plan_enabled) or (not intent.requires_plan):
            # 简单任务：单次流直跑。make_steps=False —— 前端只在 task_plan 注册的步骤才会渲染，
            # 而简单路径无法预知工具调用步骤，故不发射 task_step（避免聊天区刷出孤儿「步骤 N」标题）；
            # 工具活动仍通过 tool_start/tool_end 事件展示。终态走 task_simple。
            session.publish(ev_task_plan(steps=[], plan_id=session.plan_id))
            _stream_session(session, agent, {"messages": input_messages}, make_steps=False, max_turns=max_turns)
            _finish_run(session)
            return

        # 复杂任务：规划 + 确认门 + 逐步执行
        session.publish(ev_thinking("plan", "正在制定执行计划…"))
        session.publish(ev_progress("plan", "⏳ 正在制定执行计划…"))
        plan = TaskPlanner(provider).plan(intent)
        flat = plan.steps
        plan_steps = [_to_plan_step(s, session.plan_id) for s in flat]
        session.steps = plan_steps
        session.plan_steps = flat
        session.publish(ev_task_plan(plan_steps, plan_id=session.plan_id))

        # 计划级确认门（阻塞，等待前端 plan_confirm_result）
        pending = confirmation_policy(flat, preset)
        if pending:
            session.publish(ev_task_plan_confirm(session.plan_id, len(flat), len(pending), pending))
            if not _await_plan_confirm(session):
                # 用户拒绝计划：清空并结束
                session.steps = []
                session.plan_steps = []
                session.publish(ev_done(cancelled=True))
                return

        # 逐步执行
        _run_plan_steps(session, agent, input_messages, intent, flat, plan_steps, max_turns=max_turns)

        if session.cancelled:
            session.publish(ev_done(cancelled=True))
            return
        _finalize_steps(session)
        session.publish(ev_task_done(session.plan_id, _summary(session)))
        session.publish(ev_done(cancelled=False))

    except Exception as e:  # noqa: BLE001
        tb = traceback.format_exc()
        session.publish(ev_error(f"{type(e).__name__}: {e}\n{tb[:3000]}"))
        session.publish(ev_done(cancelled=False))
    finally:
        # 回写本轮助手文本到历史（取消/异常也保留已产出的部分），供后续轮次上下文复用
        if session.assistant_buffer:
            _final_text = "".join(session.assistant_buffer)
            session.add_message(ChatMessage(role="assistant", content=_final_text))
            # 全程未拿到模型真实 usage → 用估算补齐，避免统计恒为 0
            if session.usage.call_count == 0 and usage is not None:
                session.record_usage(
                    input_tokens=int(getattr(usage, "total_tokens", 0) or 0),
                    output_tokens=int(estimate_tokens(_final_text)),
                    real=False,
                )
            session.assistant_buffer = []
        # 跨会话长期记忆自动回写（默认关闭；仅当用户显式说「记住…」时才写 AGENTS.md）
        if memory_auto_writeback:
            try:
                written = memory_store.maybe_writeback(user_message)
                if written:
                    session.publish(ev_thinking("memory", f"已记住 {len(written)} 条长期记忆"))
            except Exception:
                pass
        session.running = False


# ---------------- 计划步骤 <-> WS 模型转换 ----------------

def _to_plan_step(f: Any, plan_id: str) -> TaskPlanStep:
    """把一个扁平步骤（planning.FlatStep）转换为前端 TaskPlanStep。

    注意：parentStepId / dependencies 的「step 间引用」需要全局 index→id 映射才能回填，
    这里先填基础字段，嵌套关系由调用方（_run_agent 计划路径）统一回填。
    """
    return TaskPlanStep(
        id=new_step_id(),
        index=f.index,
        title=f.description[:80],
        description=f.description,
        safety=f.safety,
        # 契约对齐：前端要求枚举 simple/moderate/complex，规划器内部是 1-10 整数
        complexity=complexity_to_enum(f.complexity),
        dependencies=[str(d) for d in f.dependencies],
        status="pending",
        parentStepId=None,
        depth=f.depth,
        path=f.path,
    )


# ---------------- 阻塞式计划确认门 ----------------

def _await_plan_confirm(session: Session) -> bool:
    """阻塞 runner 线程，直到 WS 回传 plan_confirm_result（或用户取消唤醒）。返回是否批准。"""
    fut: concurrent.futures.Future = concurrent.futures.Future()
    session.register_plan_confirm(fut)
    try:
        res = fut.result()  # 无超时：等待用户评审（cancel 会唤醒为拒绝）
    except Exception:
        res = {"approved": False}
    if isinstance(res, dict):
        return bool(res.get("approved"))
    return False


# ---------------- 流式映射 ----------------

def _normalize_chunk(chunk: Any) -> dict:
    """兼容两种 chunk 形态：(namespace, chunk_dict) 元组 或 直接 dict。"""
    if isinstance(chunk, tuple) and len(chunk) == 2 and isinstance(chunk[0], tuple):
        return chunk[1] if isinstance(chunk[1], dict) else {}
    if isinstance(chunk, dict):
        return chunk
    return {}


def _map_chunk(session: Session, chunk: Any, make_steps: bool = True, text_sink: list[str] | None = None) -> None:
    chunk = _normalize_chunk(chunk)
    ctype = chunk.get("type")
    if ctype != "messages":
        return  # updates/custom 暂由我们自己的 step 追踪覆盖

    data = chunk.get("data")
    token = None
    if isinstance(data, tuple) and data:
        token = data[0]
    elif hasattr(data, "content") or hasattr(data, "tool_call_chunks"):
        token = data
    if token is None:
        return

    # 真实用量（模型回传）：只在消息结束块记账，避免同一条消息的中间 chunk 重复累加
    _um = getattr(token, "usage_metadata", None)
    if isinstance(_um, dict) and _um:
        _rm = getattr(token, "response_metadata", None) or {}
        _finish = _rm.get("finish_reason") if isinstance(_rm, dict) else None
        if _finish:
            _inp = int(_um.get("input_tokens") or 0)
            _out = int(_um.get("output_tokens") or 0)
            if _inp or _out:
                session.record_usage(input_tokens=_inp, output_tokens=_out, real=True)

    # 文本增量
    content = getattr(token, "content", None)
    if content and not getattr(token, "tool_call_chunks", None):
        if isinstance(content, str) and content:
            session.assistant_buffer.append(content)
            if text_sink is not None:
                text_sink.append(content)
            session.publish(ev_text(content))
        elif isinstance(content, list):
            for block in content:
                if isinstance(block, dict) and block.get("type") == "text" and block.get("text"):
                    session.assistant_buffer.append(block["text"])
                    if text_sink is not None:
                        text_sink.append(block["text"])
                    session.publish(ev_text(block["text"]))
        return

    # 工具调用开始
    tcc = getattr(token, "tool_call_chunks", None)
    if tcc:
        for tc in tcc:
            name = tc.get("name")
            if not name:
                continue
            tid = tc.get("id") or new_tool_call_id()
            risk = TOOL_RISK.get(name, "safe")
            if make_steps:
                step = TaskPlanStep(
                    id=new_step_id(), index=len(session.steps),
                    title=name, description=str(tc.get("args", ""))[:300],
                    status="running", safety=risk,
                )
                session.steps.append(step)
                session._tool_step[tid] = step
                session.publish(ev_task_step(session.plan_id, step))
            session.publish(ev_tool_start(name, tid, tc.get("args"), risk_level=risk))
            session.add_tool_history({"toolCallId": tid, "toolName": name, "params": tc.get("args")})
        return

    # 工具结果结束
    if token.__class__.__name__ == "ToolMessage":
        tcid = getattr(token, "tool_call_id", None)
        name = getattr(token, "name", "tool")
        output = str(getattr(token, "content", ""))[:4000]
        session.publish(ev_tool_end(name, tcid or new_tool_call_id(),
                                    {"success": True, "output": output}))
        if tcid:
            for _h in session.tool_history:  # 回填结果，便于 tool-rerun 展示历史
                if _h.get("toolCallId") == tcid:
                    _h["result"] = {"success": True, "output": output}
                    break
        step = session._tool_step.get(tcid) if (make_steps and tcid) else None
        if step is not None:
            step.status = "completed"
            session.publish(ev_task_step(session.plan_id, step))


def _stream_session(session: Session, agent: Any, inputs: dict, make_steps: bool = True,
                    max_turns: int = 30, text_sink: list[str] | None = None) -> None:
    """跑一次 agent.stream（单次对话轮 / 单步聚焦子循环）。"""
    turn = 0
    for chunk in agent.stream(
        inputs,
        stream_mode=["updates", "messages"],
        subgraphs=True,
        version="v2",
    ):
        turn += 1
        if session.cancelled:
            break
        if max_turns and turn > max_turns * 50:  # 粗粒度上限保护
            break
        _map_chunk(session, chunk, make_steps=make_steps, text_sink=text_sink)


# ---------------- 逐步执行（含重试） ----------------

def _run_plan_steps(session: Session, agent: Any, input_messages: list, intent: Any,
                    flat: list, plan_steps: list, max_turns: int = 30) -> None:
    """按 plan_steps 顺序逐步执行；失败重试，仍失败则 task_pause + 跳过剩余。"""
    prior_summary = ""
    for i, fstep in enumerate(flat):
        if session.cancelled:
            break
        step = plan_steps[i]
        step.status = "running"
        session.publish(ev_task_step(session.plan_id, step))

        step_prompt = build_step_prompt(intent, flat, i, prior_summary)
        inputs = {"messages": input_messages + [{"role": "user", "content": step_prompt}]}

        success, result_text = _execute_step(session, agent, inputs, step, max_turns=max_turns)
        if success:
            step.status = "completed"
            step.thinking = result_text
            prior_summary += f"\n步骤{i + 1}（{fstep.description}）：已完成。{result_text[:300]}"
        else:
            step.status = "failed"
            step.thinking = result_text
            session.publish(ev_task_step(session.plan_id, step))
            session.publish(ev_task_pause(reason=f"步骤 {i + 1} 执行失败：{result_text[:200]}"))
            # 跳过剩余步骤
            for j in range(i + 1, len(flat)):
                plan_steps[j].status = "skipped"
                session.publish(ev_task_step(session.plan_id, plan_steps[j]))
            return
        session.publish(ev_task_step(session.plan_id, step))


def _execute_step(session: Session, agent: Any, inputs: dict, step: TaskPlanStep,
                  max_turns: int = 30, max_retries: int = 2) -> tuple[bool, str]:
    """执行单个步骤（聚焦子循环）。返回 (是否成功, 结果文本)。"""
    retry = 0
    step_text: list[str] = []
    while True:
        step.retryCount = retry
        if retry > 0:
            # 重试中：仍保持 running，并下发 retryCount 让前端展示"重试中"
            step.status = "running"
            session.publish(ev_task_step(session.plan_id, step))
        try:
            _stream_session(session, agent, inputs, make_steps=False,
                            max_turns=max_turns, text_sink=step_text)
            return True, "".join(step_text).strip() or "（已执行完成）"
        except Exception as e:  # noqa: BLE001
            retry += 1
            if retry > max_retries:
                return False, f"异常：{type(e).__name__}: {e}"
            # 否则进入下一轮重试（retryCount 在下轮循环头更新）


# ---------------- 收尾 ----------------

def _finalize_steps(session: Session) -> None:
    """收尾前把残留的 running 步骤修正为 completed。

    个别 deepagents 流式实现不会把工具结果 ToolMessage 作为 messages chunk 回传，
    导致对应步骤卡在 running 永不 completed；运行已正常结束时应兜底收口，避免统计/展示错误。
    """
    for s in session.steps:
        if s.status == "running":
            s.status = "completed"


def _finish_run(session: Session) -> None:
    """简单任务单次流后的收尾：按是否产生步骤决定 task_simple / task_done。"""
    if session.cancelled:
        session.publish(ev_done(cancelled=True))
        return
    _finalize_steps(session)
    if not session.steps:
        session.publish(ev_task_simple())
    else:
        session.publish(ev_task_done(session.plan_id, _summary(session)))
    session.publish(ev_done(cancelled=False))


def _summary(session: Session) -> TaskSummary:
    total = len(session.steps)
    done = len([s for s in session.steps if s.status == "completed"])
    failed = len([s for s in session.steps if s.status == "failed"])
    skipped = len([s for s in session.steps if s.status == "skipped"])
    overview = f"完成 {done}/{total} 步"
    if skipped:
        overview += f"，跳过 {skipped} 步"
    if failed:
        overview += f"，失败 {failed} 步"
    return TaskSummary(
        overview=overview,
        stats={"total": total, "done": done, "failed": failed, "skipped": skipped},
        sections=[{
            "severity": "ok" if failed == 0 else "minor",
            "title": "任务执行", "detail": f"共 {total} 步，成功 {done}，失败 {failed}，跳过 {skipped}。",
        }],
    )
