package com.moforge.core.agent;

/**
 * 任务步骤事件 — 单个步骤状态变化（running/completed/failed）时发出。
 *
 * @param planId    计划标识
 * @param stepId    步骤标识
 * @param stepIndex 步骤序号
 * @param status    步骤状态
 * @param detail    详情（如重试原因）
 * @param result    结果说明
 * @author jizhen
 * @CreateDate: 2026/9/17 03:55
 * @Version: 1.0
 */
public record TaskStepEvent(
        String planId,
        String stepId,
        int stepIndex,
        String status,
        String detail,
        String result
) implements AgentEvent {
}
