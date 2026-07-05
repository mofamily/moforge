package com.aitool.core.agent;

/**
 * Agent 事件 -- 密封接口。
 *
 * 支持 12 种事件类型，覆盖完整的 Agent 生命周期：
 * - 基础事件: Text, ToolStart, ToolEnd, ToolApprovalRequest, Error, Done
 * - 上下文事件: ContextInfo
 * - 任务规划事件: TaskPlan, TaskPlanConfirm, TaskStep, TaskPause, TaskDone
 */
public sealed interface AgentEvent
    permits TextEvent, ToolStartEvent, ToolEndEvent, ToolApprovalRequestEvent,
            ErrorEvent, DoneEvent, ContextInfoEvent,
            TaskPlanEvent, TaskPlanConfirmEvent, TaskStepEvent,
            TaskPauseEvent, TaskDoneEvent {}
