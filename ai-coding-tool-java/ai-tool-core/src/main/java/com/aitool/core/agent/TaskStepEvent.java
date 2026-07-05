package com.aitool.core.agent;

/** 任务步骤事件 */
public record TaskStepEvent(
    String planId,
    String stepId,
    int stepIndex,
    String status,
    String detail,
    String result
) implements AgentEvent {}
