package com.moforge.web.service;

import com.moforge.web.dto.ChatRequest;

/**
 * AgentWebService 接口。
 *
 * @author jizhen
 * @CreateDate: 2026/9/18 19:20
 * @Version: 1.0
 */
public interface AgentWebService {

    void runAgent(String sessionId, String message, ChatRequest.AgentConfig agentConfig);

    void cancelAgent(String sessionId);
}
