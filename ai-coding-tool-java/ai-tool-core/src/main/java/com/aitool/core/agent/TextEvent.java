package com.aitool.core.agent;

/** 文本事件 */
public record TextEvent(String content) implements AgentEvent {}
