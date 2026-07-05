package com.aitool.core.agent;

/** 任务暂停事件 */
public record TaskPauseEvent(
    String planId,
    String stepId,
    String reason,
    String message
) implements AgentEvent {}
