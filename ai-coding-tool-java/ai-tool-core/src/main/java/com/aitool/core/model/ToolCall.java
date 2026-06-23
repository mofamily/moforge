package com.aitool.core.model;

/**
 * 工具调用指令。
 *
 * 当 LLM 决定"调用某个工具"时，返回此结构。
 * 包含工具名和 JSON 格式的参数。
 *
 * 示例：LLM 决定读取文件
 * {
 *   id: "call_abc123",
 *   function: {
 *     name: "read_file",
 *     arguments: "{\"path\":\"src/main.java\"}"
 *   }
 * }
 */
public record ToolCall(String id, ToolCallFunction function) {}
