package com.moforge.core.agent;

import java.util.List;

/**
 * 任务计划事件 — 把待执行的计划步骤清单推送给前端展示。
 *
 * @param planId 计划标识
 * @param steps  步骤信息列表（见 {@link TaskStepInfo}）
 * @author jizhen
 * @CreateDate: 2026/9/17 03:55
 * @Version: 1.0
 */
public record TaskPlanEvent(
        String planId,
        List<TaskStepInfo> steps
) implements AgentEvent {

    /**
     * 计划中的单个步骤信息 — 纯数据载体，描述步骤的元数据。
     *
     * @param id           步骤唯一标识
     * @param index        步骤序号（从 0 开始）
     * @param title        步骤标题
     * @param description  步骤描述
     * @param safety       安全等级
     * @param complexity   复杂度
     * @param dependencies 依赖的前置步骤标识列表
     */
    public record TaskStepInfo(
            String id,
            int index,
            String title,
            String description,
            String safety,
            String complexity,
            List<String> dependencies
    ) {
    }
}
