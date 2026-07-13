package com.aitool.core.agent;

/**
 * 任务完成事件 — 整个计划执行完毕后发出。
 *
 * @param planId 计划标识
 * @param status 结束状态：completed 或 cancelled
 */
public record TaskDoneEvent(
    String planId,
    String status
) implements AgentEvent {}
