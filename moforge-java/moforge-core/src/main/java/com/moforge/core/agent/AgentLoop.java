package com.moforge.core.agent;

/**
 * Agent 核心循环接口 — 驱动一次完整的人机协作会话。
 *
 * <p>实现类（{@link AgentLoopImpl}）采用 ReAct 模式：把用户消息与工具列表交给 LLM，
 * 流式接收模型输出（文本或工具调用），执行工具并把结果回填历史，循环直至产出最终回复或出错。
 * 调用方通过 {@link AgentEventHandler} 异步接收过程中产生的各类事件。</p>
 *
 * @author jizhen
 * @CreateDate: 2026/9/17 03:55
 * @Version: 1.0
 */
public interface AgentLoop {
    /**
     * 启动一次 Agent 会话循环。
     *
     * @param userMessage 用户本轮输入
     * @param handler     事件处理器，用于接收文本/工具调用/错误/完成等事件
     */
    void run(String userMessage, AgentEventHandler handler);

    /**
     * 获取当前循环的运行状态快照（轮次、上限与状态标识）。
     *
     * @return 当前 {@link AgentState}
     */
    AgentState getState();
}
