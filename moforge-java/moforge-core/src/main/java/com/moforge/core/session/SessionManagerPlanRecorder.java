package com.moforge.core.session;

import com.moforge.core.agent.PlanRecorder;
import com.moforge.core.agent.TraceEntry;

import java.util.UUID;

/**
 * 将 AgentLoopImpl 的计划记录事件桥接到 SQLite 持久化（G7 补齐）。
 * <p>
 * 实现 PlanRecorder 接口，把计划/步骤/工具调用写入 SessionManager 的
 * task_plans / task_steps / task_tool_calls 三张表。
 *
 * @author jizhen
 * @CreateDate: 2026/9/17 03:55
 * @Version: 1.0
 */
public class SessionManagerPlanRecorder implements PlanRecorder {

    /**
     * 被桥接的底层持久化管理器
     */
    private final SessionManager sessionManager;

    /**
     * Session Manager Plan Recorder。
     *
     * @param sessionManager session Manager
     */
    public SessionManagerPlanRecorder(SessionManager sessionManager) {
        this.sessionManager = sessionManager;
    }

    /**
     * 记录一个新计划（目标/范围等留空，由 AgentLoop 后续步骤填充）。
     */
    @Override
    public void recordPlan(String planId, String sessionId, String userMessage, int stepsCount) {
        sessionManager.saveTaskPlan(planId, sessionId, userMessage, "", "", "[]", stepsCount);
    }

    /**
     * 持久化计划中的一个步骤（含安全等级 / 复杂度等元数据，供后续审计与恢复）。
     */
    @Override
    public void recordStep(String stepId, String planId, int index, String title,
                           String description, String safety, String complexity,
                           String dependenciesJson) {
        sessionManager.saveTaskStep(stepId, planId, index, title, description,
                safety, complexity, dependenciesJson);
    }

    /**
     * 更新某步骤的运行状态与结果摘要（失败时的错误信息一并落库）。
     */
    @Override
    public void updateStep(String stepId, String status, String resultSummary, String errorMessage) {
        sessionManager.updateTaskStep(stepId, status, resultSummary, errorMessage);
    }

    /**
     * 记录步骤内的一次工具调用；callId 为 null 时自动生成，保证调用记录唯一可追溯。
     */
    @Override
    public void recordToolCall(String callId, String stepId, String planId, String toolName,
                               String requestJson, String responseJson, String status, Long durationMs) {
        String id = callId != null ? callId : UUID.randomUUID().toString();
        sessionManager.saveTaskToolCall(id, stepId, planId, toolName,
                requestJson, responseJson, status, durationMs);
    }

    /**
     * 能力 B：桥接轨迹落库到 agent_trace 表。
     */
    @Override
    public void recordTrace(TraceEntry entry) {
        sessionManager.appendTrace(entry);
    }

    /**
     * 能力 C（层2）：桥接 token 成本累加落库到 usage_stats 表。
     */
    @Override
    public void recordUsage(String sessionId, String model, int promptTokens,
                            int completionTokens, double costUsd) {
        sessionManager.addUsage(sessionId, model, promptTokens, completionTokens, costUsd);
    }
}
