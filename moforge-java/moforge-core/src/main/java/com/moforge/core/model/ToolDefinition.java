package com.moforge.core.model;

/**
 * 工具定义 -- 发送给 LLM 的工具描述。
 *
 * <p>OpenAI 兼容 Function Calling 协议中的顶层工具对象，
 * 当前仅包裹一个 {@link ToolFunction}（即 type=function 的工具）。</p>
 *
 * @author jizhen
 * @CreateDate: 2026/9/17 03:55
 * @Version: 1.0
 */
public record ToolDefinition(ToolFunction function) {
}
