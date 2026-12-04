package com.moforge.springai.agent.impl;

import com.moforge.springai.agent.IntentAnalyzer;
import org.springframework.ai.chat.model.ChatModel;
import org.springframework.stereotype.Component;

import java.util.Set;

/**
 * 意图分析：判断用户请求是否需要走「任务规划」多步执行（对齐 deepagent IntentAnalyzer）。
 * <p>首版用关键词 + 长度启发式（确定性、零额外 LLM 调用；对齐 deepagent 的「关键词兜底」）。
 * LLM 精判可作为后续增强，不影响主链路。</p>
 *
 * @author jizhen
 * @CreateDate: 2026/9/10 00:48
 * @Version: 1.0
 */
@Component
public class IntentAnalyzerImpl implements IntentAnalyzer {

    /**
     * 命中即倾向走任务规划的多步信号关键词集合（匹配时统一转小写）。
     */
    private static final Set<String> PLAN_KEYWORDS = Set.of(
            "实现", "搭建", "重构整个", "重构", "创建项目", "新建项目", "分步骤", "计划",
            "多文件", "多个文件", "整个项目", "系统", "架构", "脚手架", "scaffold",
            "implement", "build a", "set up", "refactor", "plan"
    );

    /**
     * 判定用户请求是否需要走任务规划（多步执行）。
     *
     * <p>启发式（确定性、零额外 LLM 调用）：内容超 80 字、命中规划关键词、或含序列连接词
     * （先…再… / 第一步…第二步…）即返回 true。</p>
     *
     * @param chatModel 当前聊天模型（预留精判扩展，当前未使用）
     * @param content   用户消息正文（为 null / blank 时直接返回 false）
     * @return 需规划返回 true，否则 false
     */
    public boolean requiresPlan(ChatModel chatModel, String content) {
        if (content == null || content.isBlank()) {
            return false;
        }
        String lower = content.toLowerCase();
        // 长任务或显式多步信号 => 规划
        if (content.length() > 80) {
            return true;
        }
        for (String kw : PLAN_KEYWORDS) {
            if (lower.contains(kw.toLowerCase())) {
                return true;
            }
        }
        // 含序列连接词（先…再…；第一步…第二步…）
        if (lower.contains("第一步") || lower.contains("先") && lower.contains("再")
                || lower.contains("然后") && lower.contains("最后")) {
            return true;
        }
        return false;
    }
}
