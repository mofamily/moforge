package com.moforge.springai.agent;

import org.springframework.ai.chat.model.ChatModel;

/**
 * IntentAnalyzer 接口。
 *
 * @author jizhen
 * @CreateDate: 2026/9/18 19:20
 * @Version: 1.0
 */
public interface IntentAnalyzer {

    boolean requiresPlan(ChatModel chatModel, String content);
}
