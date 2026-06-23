package com.aitool.core.agent;

/**
 * Agent 事件 -- 密封接口。
 */
public sealed interface AgentEvent
    permits TextEvent, ToolStartEvent, ToolEndEvent, ErrorEvent, DoneEvent {}
