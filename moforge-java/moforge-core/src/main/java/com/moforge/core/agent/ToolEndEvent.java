package com.moforge.core.agent;

import com.moforge.core.model.ToolResult;

/**
 * 工具调用结束事件 — 在工具执行完毕后发出，携带结果与状态。
 *
 * @param toolName 工具名称
 * @param result   工具执行结果（成功标志、输出或错误）
 * @author jizhen
 * @CreateDate: 2026/9/17 03:55
 * @Version: 1.0
 */
public record ToolEndEvent(String toolName, ToolResult result) implements AgentEvent {
}
