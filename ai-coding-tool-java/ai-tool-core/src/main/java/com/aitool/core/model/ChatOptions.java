package com.aitool.core.model;

import java.util.List;

/**
 * 对话选项。
 *
 * 控制 LLM 行为的参数：
 * - model:        模型名（如 qwen-plus, deepseek-chat）
 * - maxTokens:    最大输出 token 数（控制回复长度）
 * - temperature:  温度参数（0.0=确定, 1.0=随机，控制创造性）
 * - tools:        可用的工具列表（Phase 2 Function Calling 使用）
 * - stream:       是否使用流式响应
 */
public record ChatOptions(
    String model,
    int maxTokens,
    double temperature,
    List<ToolDefinition> tools,
    boolean stream,
    String proxy
) {
    public ChatOptions(String model, int maxTokens, double temperature,
                        List<ToolDefinition> tools, boolean stream) {
        this(model, maxTokens, temperature, tools, stream, null);
    }
}
