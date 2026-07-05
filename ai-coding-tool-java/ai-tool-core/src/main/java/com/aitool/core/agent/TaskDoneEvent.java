package com.aitool.core.agent;

/** 任务完成事件 */
public record TaskDoneEvent(
    String planId,
    String status
) implements AgentEvent {}
