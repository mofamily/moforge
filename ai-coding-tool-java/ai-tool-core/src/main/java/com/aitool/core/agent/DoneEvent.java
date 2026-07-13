package com.aitool.core.agent;

/**
 * 完成事件 — 表示本次 Agent 会话已正常结束（无论是否产生文本）。
 *
 * <p>无载荷，仅作为循环终止的信号，调用方据此收尾 UI 或落库。</p>
 */
public record DoneEvent() implements AgentEvent {}
