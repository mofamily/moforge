package com.moforge.core.agent;

/**
 * 计划确认事件 — 计划生成后发出，触发前端展示确认 UI，后端等待用户确认。
 *
 * @param planId     计划标识
 * @param stepsCount 计划包含的步骤数量
 * @author jizhen
 * @CreateDate: 2026/9/17 03:55
 * @Version: 1.0
 */
public record TaskPlanConfirmEvent(
        String planId,
        int stepsCount
) implements AgentEvent {
}
