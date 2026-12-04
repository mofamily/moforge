package com.moforge.core.model;

/**
 * 工具调用中的函数信息。
 *
 * <p>对应一次 Function Calling 中 {@code function} 字段的内容，
 * 描述 LLM 希望调用的具体函数及其入参。</p>
 * <p>
 * - name:      要调用的工具（函数）名称，需与 {@link ToolDefinition} 中注册的一致
 * - arguments: 调用参数，为 JSON 字符串（需由工具 handler 解析后使用）
 *
 * @author jizhen
 * @CreateDate: 2026/9/17 03:55
 * @Version: 1.0
 */
public record ToolCallFunction(String name, String arguments) {
}
