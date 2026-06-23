package com.aitool.core.model;

import java.util.Map;

/**
 * 工具定义 -- 发送给 LLM 的工具描述。
 */
public record ToolDefinition(ToolFunction function) {}
