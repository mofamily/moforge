package com.moforge.core.model;

/**
 * 工具调用指令。
 * <p>
 * 当 LLM 决定"调用某个工具"时，返回此结构。
 * 包含工具名和 JSON 格式的参数。
 * <p>
 * 示例：LLM 决定读取文件
 * {
 * id: "call_abc123",
 * function: {
 * name: "read_file",
 * arguments: "{\"path\":\"src/main.java\"}"
 * }
 * }
 *
 * @author jizhen
 * @CreateDate: 2026/9/17 03:55
 * @Version: 1.0
 */
public record ToolCall(String id, ToolCallFunction function) {
}
