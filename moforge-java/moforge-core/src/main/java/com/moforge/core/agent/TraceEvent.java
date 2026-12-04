package com.moforge.core.agent;

/**
 * 能力 B：Agent 循环轨迹事件。
 * <p>
 * 由 AgentLoopImpl 在每轮（context / llm_request / llm_response）与每次工具调用（tool）
 * 各发出一条，包裹 {@link TraceEntry}。后端（web / springai）收到后落库 agent_trace 表并转发前端，
 * 前端 TracePanel 按 entry.kind 分栏回放。
 *
 * @author jizhen
 * @CreateDate: 2026/9/18 17:24
 * @Version: 1.0
 */
public record TraceEvent(TraceEntry entry) implements AgentEvent {
}
