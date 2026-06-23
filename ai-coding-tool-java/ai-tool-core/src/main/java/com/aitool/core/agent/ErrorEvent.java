package com.aitool.core.agent;

/** 错误事件 */
public record ErrorEvent(String message) implements AgentEvent {}
