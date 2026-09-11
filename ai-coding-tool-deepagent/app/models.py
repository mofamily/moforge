"""数据模型 + WebSocket 事件构造器。

WS 事件 type 字段严格对齐前端 packages/web/src/types/ws.ts：
connected / text / thinking / tool_start / tool_end / task_plan / task_step /
task_pause / task_done / task_simple / interrupt / file_changed / context_hint /
context_usage / progress / heartbeat / cost_update / stuck_warning / done / error /
server_log / trust_list。前端不消费的旧 type 一律不发送。
"""

from __future__ import annotations

import time
import uuid
from typing import Any, Literal

from pydantic import BaseModel, Field


# ---------------- REST 层数据模型 ----------------

class ChatMessage(BaseModel):
    id: str = Field(default_factory=lambda: uuid.uuid4().hex)
    role: Literal["user", "assistant", "system", "tool"] = "user"
    content: str = ""
    images: list[dict] | None = None
    toolCalls: list[dict] | None = None
    toolResults: list[dict] | None = None
    thinking: list[str] | None = None
    timestamp: int = Field(default_factory=lambda: int(time.time() * 1000))
    streaming: bool = False


class TaskPlanStep(BaseModel):
    id: str
    index: int
    title: str
    description: str = ""
    expectedOutcome: str | None = None
    safety: str = "safe"
    complexity: str = "simple"
    dependencies: list[str] = Field(default_factory=list)
    status: str = "pending"
    parentStepId: str | None = None
    depth: int = 0
    path: str = ""
    thinking: str | None = None
    retryCount: int = 0


class TaskSummary(BaseModel):
    overview: str = ""
    stats: dict = Field(default_factory=lambda: {"total": 0, "done": 0, "failed": 0, "skipped": 0})
    sections: list[dict] = Field(default_factory=list)


class TaskStateSnapshot(BaseModel):
    plan: dict | None = None
    steps: list[TaskPlanStep] = Field(default_factory=list)
    stepsTree: list[dict] = Field(default_factory=list)
    toolCalls: list[dict] = Field(default_factory=list)
    hasPendingInterrupt: bool = False
    isRunning: bool = False
    simpleTaskDone: bool = False


class InterruptResponse(BaseModel):
    # kind: confirm | choice | input
    kind: str
    approved: bool | None = None
    reason: str | None = None
    remember: bool | None = None
    optionId: str | None = None
    text: str | None = None


# ---------------- WS 事件构造器 ----------------

def ws_event(event_type: str, **fields: Any) -> dict:
    return {"type": event_type, **fields}


def ev_connected(session_id: str, client_id: str) -> dict:
    return ws_event("connected", sessionId=session_id, clientId=client_id,
                    message="WebSocket connection established")


def ev_text(content: str) -> dict:
    return ws_event("text", content=content)


def ev_thinking(phase: str, content: str, **kw: Any) -> dict:
    return ws_event("thinking", phase=phase, content=content, **kw)


def ev_tool_start(tool_name: str, tool_call_id: str, params: Any,
                  risk_level: str = "safe", requires_approval: bool = False, **kw: Any) -> dict:
    return ws_event("tool_start", toolName=tool_name, toolCallId=tool_call_id,
                    params=params, riskLevel=risk_level, requiresApproval=requires_approval, **kw)


def ev_tool_end(tool_name: str, tool_call_id: str, result: dict, **kw: Any) -> dict:
    return ws_event("tool_end", toolName=tool_name, toolCallId=tool_call_id,
                    result=result, **kw)


def ev_task_plan(steps: list[TaskPlanStep], plan_id: str, **kw: Any) -> dict:
    return ws_event("task_plan", planId=plan_id,
                    steps=[s.model_dump() for s in steps], **kw)


def ev_task_step(plan_id: str, step: TaskPlanStep) -> dict:
    ev = ws_event("task_step", planId=plan_id, stepId=step.id, stepIndex=step.index,
                  status=step.status, detail=step.description, result=step.thinking)
    if step.retryCount and step.retryCount > 0:
        ev["retryCount"] = step.retryCount
    return ev


def ev_task_plan_confirm(plan_id: str, steps_count: int, pending_count: int,
                         pending_steps: list[dict], **kw: Any) -> dict:
    """计划级确认门（阻塞）：前端收到后进入 planConfirming 等待用户 approve/reject。

    pending_steps: [{index, title, reason}]（需用户确认的高风险步骤）。
    """
    return ws_event("task_plan_confirm", planId=plan_id, stepsCount=steps_count,
                    pendingCount=pending_count, pendingSteps=pending_steps, **kw)


def ev_task_pause(reason: str = "", **kw: Any) -> dict:
    """步骤执行失败或需人工介入时暂停，标记剩余步骤跳过。"""
    return ws_event("task_pause", reason=reason, **kw)


def ev_task_done(plan_id: str, summary: TaskSummary) -> dict:
    return ws_event("task_done", planId=plan_id, summary=summary.model_dump())


def ev_task_simple(label: str = "简单任务已完成") -> dict:
    return ws_event("task_simple", label=label)


def ev_interrupt(interrupt_id: str, kind: str, title: str, message: str | None = None,
                 options: list[dict] | None = None, allow_custom: bool = False,
                 risk_level: str = "safe", impact: str | None = None,
                 allow_remember: bool = False, **kw: Any) -> dict:
    return ws_event("interrupt", interruptId=interrupt_id, kind=kind, title=title,
                    message=message, options=options or [], allowCustom=allow_custom,
                    riskLevel=risk_level, impact=impact, allowRemember=allow_remember, **kw)


def ev_file_changed(path: str, operation: str, old_content: str = "", new_content: str = "",
                    diff: str = "", additions: int = 0, deletions: int = 0) -> dict:
    return ws_event("file_changed", path=path, operation=operation, oldContent=old_content,
                    newContent=new_content, diff=diff, additions=additions, deletions=deletions)


def ev_progress(phase: str, message: str) -> dict:
    return ws_event("progress", phase=phase, message=message)


def ev_heartbeat(phase: str) -> dict:
    return ws_event("heartbeat", phase=phase, ts=int(time.time() * 1000))


def ev_cost_update(input_tokens: int, output_tokens: int, estimated_cost_usd: float = 0.0) -> dict:
    return ws_event("cost_update", inputTokens=input_tokens, outputTokens=output_tokens,
                    estimatedCostUsd=estimated_cost_usd)


def ev_done(cancelled: bool = False) -> dict:
    return ws_event("done", cancelled=cancelled)


def ev_error(content: str) -> dict:
    return ws_event("error", content=content)


def ev_server_log(level: str, message: str) -> dict:
    return ws_event("server_log", level=level, message=message,
                    timestamp=int(time.time() * 1000))


def ev_trust_list(grants: list[dict]) -> dict:
    return ws_event("trust_list", grants=grants)


def ev_context_hint(label: str, topics: list[str] | None = None,
                    turn_count: int = 0, key_fact_count: int = 0) -> dict:
    return ws_event("context_hint", hint={
        "label": label,
        "topics": topics or [],
        "turnCount": turn_count,
        "keyFactCount": key_fact_count,
    })


def ev_context_usage(history_tokens: int = 0, retrieved_tokens: int = 0,
                     context_tokens: int = 0, total_tokens: int = 0,
                     retrieved_turns: int = 0, topics: list[str] | None = None) -> dict:
    return ws_event("context_usage", usage={
        "historyTokens": history_tokens,
        "retrievedTokens": retrieved_tokens,
        "contextTokens": context_tokens,
        "totalTokens": total_tokens,
        "retrievedTurns": retrieved_turns,
        "topics": topics or [],
    })


def new_step_id() -> str:
    return "step_" + uuid.uuid4().hex[:12]


def new_plan_id() -> str:
    return "plan_" + uuid.uuid4().hex[:12]


def new_interrupt_id() -> str:
    return "int_" + uuid.uuid4().hex[:12]


def new_tool_call_id() -> str:
    return "tc_" + uuid.uuid4().hex[:12]
