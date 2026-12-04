package com.moforge.springai.agent;

import com.moforge.springai.model.Protocol;

/**
 * AgentService 接口。
 *
 * @author jizhen
 * @CreateDate: 2026/9/18 19:20
 * @Version: 1.0
 */
public interface AgentService {

    void handleUserMessage(String sessionId, String content, String workspaceDir);

    void handlePlanConfirm(String sessionId, Protocol.PlanConfirm confirm);

    void handleCancel(String sessionId);
}
