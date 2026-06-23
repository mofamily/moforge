package com.aitool.core.agent;

import com.aitool.core.model.ToolResult;

/** 工具调用结束事件 */
public record ToolEndEvent(String toolName, ToolResult result) implements AgentEvent {}
