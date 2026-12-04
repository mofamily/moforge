package com.moforge.core.model;

import java.util.Map;

/**
 * 工具函数定义 -- Function Calling 工具描述的一部分。
 *
 * <p>描述单个可被 LLM 调用的函数的名称、用途与入参 JSON Schema，
 * 通常经 {@link ToolDefinition} 包装后随请求发送给模型。</p>
 * <p>
 * - name:        函数名称，LLM 在 {@link ToolCall} 中据此引用
 * - description: 函数用途的自然语言描述，帮助 LLM 判断是否调用
 * - parameters:  入参的 JSON Schema（Map 结构），用于约束参数格式
 *
 * @author jizhen
 * @CreateDate: 2026/9/17 03:55
 * @Version: 1.0
 */
public record ToolFunction(String name, String description, Map<String, Object> parameters) {
}
