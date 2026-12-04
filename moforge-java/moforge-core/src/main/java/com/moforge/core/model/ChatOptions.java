package com.moforge.core.model;

import java.util.List;

/**
 * 对话选项。
 * <p>
 * 控制 LLM 行为的参数：
 * - model:        模型名（如 qwen-plus, deepseek-chat）
 * - maxTokens:    最大输出 token 数（控制回复长度）
 * - temperature:  温度参数（0.0=确定, 1.0=随机，控制创造性）
 * - tools:        可用的工具列表（Phase 2 Function Calling 使用）
 * - stream:       是否使用流式响应
 * - proxy:        代理地址（如 http://127.0.0.1:7890），为 null 时不走代理
 *
 * @author jizhen
 * @CreateDate: 2026/9/17 03:55
 * @Version: 1.0
 */
public record ChatOptions(
        String model,
        int maxTokens,
        double temperature,
        List<ToolDefinition> tools,
        boolean stream,
        String proxy
) {
    /**
     * 不含代理配置的便捷构造器，等同于将 proxy 设为 null。
     */
    public ChatOptions(String model, int maxTokens, double temperature,
                       List<ToolDefinition> tools, boolean stream) {
        this(model, maxTokens, temperature, tools, stream, null);
    }
}
