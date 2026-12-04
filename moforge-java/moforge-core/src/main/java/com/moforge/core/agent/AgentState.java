package com.moforge.core.agent;

/**
 * Agent 状态快照 — 以不可变 record 承载一次运行循环的关键进度信息。
 *
 * @param turns    已执行的轮次数（从 1 开始递增）
 * @param maxTurns 允许的最大轮次，用于防止 ReAct 循环无限展开
 * @param status   当前状态标识，如 idle/thinking/acting/planning/done/error
 * @author jizhen
 * @CreateDate: 2026/9/17 03:55
 * @Version: 1.0
 */
public record AgentState(int turns, int maxTurns, String status) {
}
