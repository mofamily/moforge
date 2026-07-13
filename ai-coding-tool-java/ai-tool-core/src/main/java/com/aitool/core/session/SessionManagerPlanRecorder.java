package com.aitool.core.session;

import com.aitool.core.agent.PlanRecorder;

import java.util.UUID;

/**
 * 将 AgentLoopImpl 的计划记录事件桥接到 SQLite 持久化（G7 补齐）。
 *
 * 实现 PlanRecorder 接口，把计划/步骤/工具调用写入 SessionManager 的
 * task_plans / task_steps / task_tool_calls 三张表。
 */
public class SessionManagerPlanRecorder implements PlanRecorder {

    private final SessionManager sessionManager;

    public SessionManagerPlanRecorder(SessionManager sessionManager) {
        this.sessionManager = sessionManager;
    }

    @Override
    public void recordPlan(String planId, String sessionId, String userMessage, int stepsCount) {
        sessionManager.saveTaskPlan(planId, sessionId, userMessage, "", "", "[]", stepsCount);
    }

    @Override
    public void recordStep(String stepId, String planId, int index, String title,
                           String description, String safety, String complexity,
                           String dependenciesJson) {
        sessionManager.saveTaskStep(stepId, planId, index, title, description,
                safety, complexity, dependenciesJson);
    }

    @Override
    public void updateStep(String stepId, String status, String resultSummary, String errorMessage) {
        sessionManager.updateTaskStep(stepId, status, resultSummary, errorMessage);
    }

    @Override
    public void recordToolCall(String callId, String stepId, String planId, String toolName,
                               String requestJson, String responseJson, String status, Long durationMs) {
        String id = callId != null ? callId : UUID.randomUUID().toString();
        sessionManager.saveTaskToolCall(id, stepId, planId, toolName,
                requestJson, responseJson, status, durationMs);
    }
}
