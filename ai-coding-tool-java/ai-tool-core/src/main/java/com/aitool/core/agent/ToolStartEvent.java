package com.aitool.core.agent;

import java.util.Map;

/** 工具调用开始事件 */
public record ToolStartEvent(
    String toolCallId,
    String toolName,
    Map<String, Object> params,
    String riskLevel,
    boolean requiresApproval
) implements AgentEvent {

    public ToolStartEvent(String toolName, Map<String, Object> params) {
        this(java.util.UUID.randomUUID().toString(), toolName, params, "moderate", false);
    }
}
