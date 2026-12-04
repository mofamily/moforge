package com.moforge.core.memory;

import com.moforge.core.rag.RagService;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicInteger;

/**
 * 记忆检索器 — 会话记忆的检索入口（Java 端「会话记忆三件套」之一）。
 *
 * <p>结合两路信号，互补于现有 RagService 的语义检索：
 * <ol>
 *   <li><b>语义检索</b>：若注入了 RagService，则对用户消息做向量索引，按查询语义召回 top-K 片段；</li>
 *   <li><b>主题线程</b>：用 ThreadManager 按主题聚合历史消息，提供「同主题相关记忆」作为补充上下文。</li>
 * </ol>
 * 两路均失败安全（embedding 异常或空结果都不阻断主流程）。
 *
 * @author jizhen
 * @CreateDate: 2026/9/17 03:55
 * @Version: 1.0
 */
public class MemoryRetriever {

    private final RagService ragService; // 可为 null（无 embedding 时退化为纯主题检索）
    /**
     * threadManager。
     */
    private final ThreadManager threadManager = new ThreadManager();
    /**
     * 本次检索涉及的消息文本列表（用于向量化与召回）
     */
    private final Map<String, String> messageTexts = new ConcurrentHashMap<>();
    /**
     * 当前会话轮次计数器（从 0 递增，标记消息所属轮）
     */
    private final AtomicInteger turnCounter = new AtomicInteger(0);

    /**
     * Memory Retriever。
     *
     * @param ragService rag Service
     */
    public MemoryRetriever(RagService ragService) {
        this.ragService = ragService;
    }

    /**
     * 记住一条消息：记录主题线程 + 缓存文本 + 可选语义索引。
     */
    public void remember(String messageId, String text) {
        threadManager.addMessage(messageId, text);
        if (text != null) messageTexts.put(messageId, text);
        if (this.ragService != null) {
            try {
                int turn = turnCounter.incrementAndGet();
                ragService.indexTurn(turn, text == null ? "" : text, "");
            } catch (Exception ignored) {
                // embedding 失败不应阻断主流程
            }
        }
    }

    /**
     * 语义检索：返回与查询最相关的历史片段（依赖 RagService）。
     */
    public List<String> retrieveSemantic(String query, int k) {
        if (ragService == null) return List.of();
        try {
            return ragService.search(query, k);
        } catch (Exception e) {
            return List.of();
        }
    }

    /**
     * 主题相关记忆：返回与查询同主题的历史消息文本（最近 max 条）。
     */
    public List<String> retrieveByTopic(String query, int max) {
        List<String> ids = threadManager.getRelatedMessageIds(query);
        List<String> out = new ArrayList<>();
        for (String id : ids) {
            String t = messageTexts.get(id);
            if (t != null && !t.isBlank()) out.add(t);
            if (out.size() >= max) break;
        }
        return out;
    }

    /**
     * 执行 threads 操作。
     *
     * @return ThreadManager 结果
     */

    public ThreadManager threads() {
        return this.threadManager;
    }

    /**
     * 清空操作。
     */

    public void clear() {
        threadManager.clear();
        messageTexts.clear();
        turnCounter.set(0);
        if (this.ragService != null) ragService.clear();
    }
}
