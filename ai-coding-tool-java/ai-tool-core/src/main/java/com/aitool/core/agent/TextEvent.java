package com.aitool.core.agent;

/**
 * 文本事件 — Agent 流式生成的文本内容片段。
 *
 * @param content 模型输出的文本（已过滤敏感凭证）
 */
public record TextEvent(String content) implements AgentEvent {}
