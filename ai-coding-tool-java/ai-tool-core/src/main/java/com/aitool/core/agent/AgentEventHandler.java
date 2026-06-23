package com.aitool.core.agent;

/** 事件处理器 -- 函数式接口 */
@FunctionalInterface
public interface AgentEventHandler {
    void onEvent(AgentEvent event);
}
