package com.moforge.core.agent;

/**
 * 事件处理器 — 函数式接口，用于把 Agent 运行期间产生的事件流式投递给调用方。
 *
 * <p>所有 {@link AgentEvent} 子类（文本、工具调用、错误、任务计划等）均通过
 * {@link #onEvent(AgentEvent)} 单方法回调，调用方据此更新 UI 或落库。</p>
 *
 * @author jizhen
 * @CreateDate: 2026/9/17 03:55
 * @Version: 1.0
 */
@FunctionalInterface
public interface AgentEventHandler {
    /**
     * 接收一条 Agent 事件。
     *
     * @param event 本次产生的事件实例（详见各 {@link AgentEvent} 实现）
     */
    void onEvent(AgentEvent event);
}
