package com.moforge.springai.agent;

import com.alibaba.cloud.ai.graph.agent.ReactAgent;
import org.springframework.ai.chat.model.ChatModel;

/**
 * ReactAgentFactory 接口。
 *
 * @author jizhen
 * @CreateDate: 2026/9/18 19:20
 * @Version: 1.0
 */
public interface ReactAgentFactory {

    ReactAgent buildStepAgent(String sessionId, ChatModel chatModel, String workspaceRoot, String intent);
}
