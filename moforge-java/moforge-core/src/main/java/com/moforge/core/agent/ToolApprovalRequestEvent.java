package com.moforge.core.agent;

/**
 * 工具需要用户确认事件 — 危险操作执行前请求人工批准。
 *
 * @param message 请求确认的描述信息
 * @author jizhen
 * @CreateDate: 2026/9/17 03:55
 * @Version: 1.0
 */
public record ToolApprovalRequestEvent(String message) implements AgentEvent {
}
