package com.aitool.core.agent;

/**
 * 错误事件 — 携带一条人类可读的错误描述。
 *
 * @param message 错误说明（如 LLM 调用失败、工具执行异常等）
 */
public record ErrorEvent(String message) implements AgentEvent {}
