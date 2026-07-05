package com.aitool.core.agent;

/** 工具需要用户确认事件 */
public record ToolApprovalRequestEvent(String message) implements AgentEvent {}
