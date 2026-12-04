package com.moforge.core.agent;

/**
 * 任务暂停事件 — 计划在暂停点等待人工介入时发出。
 *
 * @param planId  计划标识
 * @param stepId  暂停所在步骤标识
 * @param reason  暂停原因（如风险/需确认）
 * @param message 提示信息
 * @author jizhen
 * @CreateDate: 2026/9/17 03:55
 * @Version: 1.0
 */
public record TaskPauseEvent(
        String planId,
        String stepId,
        String reason,
        String message
) implements AgentEvent {
}
