package com.moforge.core.model;

/**
 * 工具执行结果。
 * <p>
 * Agent 执行工具后返回的结果结构。
 * <p>
 * - success:  是否执行成功
 * - output:   输出内容（给 LLM 看的）
 * - error:    错误信息（失败时）
 *
 * @author jizhen
 * @CreateDate: 2026/9/17 03:55
 * @Version: 1.0
 */
public record ToolResult(boolean success, String output, String error) {
}
