package com.aitool.core.model;

/**
 * 工具执行结果。
 *
 * Agent 执行工具后返回的结果结构。
 *
 * - success:  是否执行成功
 * - output:   输出内容（给 LLM 看的）
 * - error:    错误信息（失败时）
 */
public record ToolResult(boolean success, String output, String error) {}
