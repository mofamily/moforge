package com.moforge.core.agent;

/**
 * 计划/步骤执行记录器（G7 补齐）。
 * <p>
 * AgentLoopImpl 在执行任务计划（executePlan）与单步（runSingleStep）过程中，
 * 通过本接口把计划、步骤、工具调用落库。使用默认方法，未设置时为空操作，
 * 保证不接持久化时不影响主流程。
 *
 * @author jizhen
 * @CreateDate: 2026/9/17 03:55
 * @Version: 1.0
 */
public interface PlanRecorder {

    /**
     * 记录一个计划
     */
    default void recordPlan(String planId, String sessionId, String userMessage, int stepsCount) {
    }

    /**
     * 记录计划中的一个步骤
     */
    default void recordStep(String stepId, String planId, int index, String title,
                            String description, String safety, String complexity,
                            String dependenciesJson) {
    }

    /**
     * 更新步骤状态（running/completed/failed 等）
     */
    default void updateStep(String stepId, String status, String resultSummary, String errorMessage) {
    }

    /**
     * 记录步骤内的一次工具调用
     */
    default void recordToolCall(String callId, String stepId, String planId, String toolName,
                                String requestJson, String responseJson, String status, Long durationMs) {
    }

    /**
     * 能力 B：记录一条 Agent 循环轨迹（context / llm_request / llm_response / tool）
     */
    default void recordTrace(TraceEntry entry) {
    }

    /**
     * 能力 C（层2）：累加某会话在某模型下的 token 与成本（增量写入 usage_stats）
     */
    default void recordUsage(String sessionId, String model, int promptTokens,
                             int completionTokens, double costUsd) {
    }
}
