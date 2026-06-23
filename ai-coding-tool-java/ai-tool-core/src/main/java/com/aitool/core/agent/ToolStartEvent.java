package com.aitool.core.agent;

import java.util.Map;

/** 工具调用开始事件 */
public record ToolStartEvent(String toolName, Map<String, Object> params) implements AgentEvent {}
