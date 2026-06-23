package com.aitool.core.model;

import java.util.List;

/**
 * 非流式对话的完整响应。
 *
 * - content:   完整的文本回复
 * - toolCalls: 工具调用列表（如果有）
 */
public record ChatResponse(String content, List<ToolCall> toolCalls) {}
