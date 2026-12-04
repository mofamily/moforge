package com.moforge.springai.memory.impl;

import com.moforge.springai.memory.SessionMemoryService;
import org.springframework.stereotype.Service;

import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.ConcurrentHashMap;

/**
 * 会话记忆服务：按 sessionId 维护滚动对话历史，供 Agent 提示注入（简化版「会话记忆三件套」）。
 * <p>注：本项目 ai-tool-core 有完整的 Topic / Thread / Memory 三件套；这里用轻量滚动窗口实现，
 * 通过把历史注入步骤提示来恢复上下文（等价于 deepagent 的「自包含 prompt 携带上下文」）。
 * 接入 Spring AI Alibaba 的 {@code MessageWindowChatMemory} + {@code MessageChatMemoryAdvisor}
 * 可作为后续增强。</p>
 *
 * @author jizhen
 * @CreateDate: 2026/9/10 00:48
 * @Version: 1.0
 */
@Service
public class SessionMemoryServiceImpl implements SessionMemoryService {

    /**
     * 各会话的滚动对话历史（每条为 "用户: "/ "助手: " 前缀的文本）。
     */
    private final ConcurrentHashMap<String, List<String>> history = new ConcurrentHashMap<>();
    /**
     * 保留的最大轮数（一轮 = 用户 + 助手各一条）。
     */
    private static final int MAX_TURNS = 20;

    /**
     * 记录一条用户消息到会话历史。
     *
     * @param sessionId 会话 ID
     * @param text      用户消息文本
     */
    public void recordUser(String sessionId, String text) {
        history.computeIfAbsent(sessionId, k -> new ArrayList<>()).add("用户: " + text);
        this.cap(sessionId);
    }

    /**
     * 记录一条助手消息到会话历史。
     *
     * @param sessionId 会话 ID
     * @param text      助手消息文本
     */
    public void recordAssistant(String sessionId, String text) {
        history.computeIfAbsent(sessionId, k -> new ArrayList<>()).add("助手: " + text);
        this.cap(sessionId);
    }

    /**
     * 渲染最近若干轮历史为提示上下文。
     */
    public String historyContext(String sessionId) {
        List<String> turns = history.get(sessionId);
        if (turns == null || turns.isEmpty()) {
            return "";
        }
        return String.join("\n", turns);
    }

    /**
     * 清除指定会话的全部历史。
     *
     * @param sessionId 会话 ID
     */
    public void clear(String sessionId) {
        history.remove(sessionId);
    }

    /**
     * 将超过最大轮数（{@code MAX_TURNS * 2} 条）的历史从头部截断。
     *
     * @param sessionId 会话 ID
     */
    private void cap(String sessionId) {
        List<String> turns = history.get(sessionId);
        if (turns != null && turns.size() > MAX_TURNS * 2) {
            turns.subList(0, turns.size() - MAX_TURNS * 2).clear();
        }
    }
}
