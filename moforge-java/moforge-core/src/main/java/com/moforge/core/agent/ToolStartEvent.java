package com.moforge.core.agent;

import java.util.Map;
import java.util.UUID;

/**
 * 工具调用开始事件 — 在工具即将执行时发出。
 *
 * @param toolCallId       工具调用标识（默认随机生成）
 * @param toolName         工具名称
 * @param params           工具参数
 * @param riskLevel        风险等级（默认 moderate）
 * @param requiresApproval 是否需要人工确认（默认 false）
 * @author jizhen
 * @CreateDate: 2026/9/17 03:55
 * @Version: 1.0
 */
public record ToolStartEvent(
        String toolCallId,
        String toolName,
        Map<String, Object> params,
        String riskLevel,
        boolean requiresApproval
) implements AgentEvent {

    /**
     * 便捷构造器：自动生成 toolCallId，风险等级取 moderate、无需确认。
     *
     * @param toolName 工具名称
     * @param params   工具参数
     */
    public ToolStartEvent(String toolName, Map<String, Object> params) {
        this(UUID.randomUUID().toString(), toolName, params, "moderate", false);
    }
}
