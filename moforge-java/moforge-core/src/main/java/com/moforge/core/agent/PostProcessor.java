package com.moforge.core.agent;

/**
 * 回复后处理器（G6 补齐）。
 * <p>
 * 在 Agent 生成最终回复后、写入历史与记忆前，对文本做轻量规整：
 * - 折叠 3 个及以上连续空行为 2 个，避免模型输出中过多的空白
 * - 去除首尾空白
 * <p>
 * 设计为可扩展：后续可加入去重、敏感信息二次过滤、引用整理等。
 *
 * @author jizhen
 * @CreateDate: 2026/9/17 03:55
 * @Version: 1.0
 */
public class PostProcessor {
    /**
     * 执行 process 操作。
     *
     * @param raw raw
     * @return String 结果
     */

    public String process(String raw) {
        if (raw == null) return null;
        // 折叠多余空行（兼容 Windows \r\n 与 Unix \n）
        String normalized = raw.replace("\r\n", "\n");
        normalized = normalized.replaceAll("(\\n[ \\t]*){3,}", "\n\n");
        return normalized.trim();
    }
}
