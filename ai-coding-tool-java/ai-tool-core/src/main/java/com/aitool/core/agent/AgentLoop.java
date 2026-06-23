package com.aitool.core.agent;

/**
 * Agent 核心循环接口
 */
public interface AgentLoop {
    void run(String userMessage, AgentEventHandler handler);
    AgentState getState();
}
