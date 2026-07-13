package com.aitool.core.model;

import java.util.Map;

/**
 * 工具定义 -- 发送给 LLM 的工具描述。
 *
 * <p>OpenAI 兼容 Function Calling 协议中的顶层工具对象，
 * 当前仅包裹一个 {@link ToolFunction}（即 type=function 的工具）。</p>
 */
public record ToolDefinition(ToolFunction function) {}
