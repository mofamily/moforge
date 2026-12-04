package com.moforge.core.model;

/**
 * 单次 LLM 调用的 token 用量（能力 B 层1 / 能力 C 层1 来源）。
 *
 * @author jizhen
 * @CreateDate: 2026/9/18 17:24
 * @Version: 1.0
 */
public record TokenUsage(
        /** 输入 token */
        int prompt,
        /** 输出 token */
        int completion,
        /** 合计 token */
        int total
) {
}
