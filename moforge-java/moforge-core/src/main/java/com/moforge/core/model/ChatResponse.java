package com.moforge.core.model;

import java.util.List;

/**
 * 非流式对话的完整响应。
 * <p>
 * - content:   完整的文本回复
 * - toolCalls: 工具调用列表（如果有）
 * - usage:     本轮 token 用量（可能为 null）
 *
 * @author jizhen
 * @CreateDate: 2026/9/18 17:24
 * @Version: 1.0
 */
public record ChatResponse(String content, List<ToolCall> toolCalls, TokenUsage usage) {
}
