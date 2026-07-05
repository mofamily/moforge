package com.aitool.core.agent;

import java.util.List;

/** 任务计划事件 */
public record TaskPlanEvent(
    String planId,
    List<TaskStepInfo> steps
) implements AgentEvent {

    public record TaskStepInfo(
        String id,
        int index,
        String title,
        String description,
        String safety,
        String complexity,
        List<String> dependencies
    ) {}
}
