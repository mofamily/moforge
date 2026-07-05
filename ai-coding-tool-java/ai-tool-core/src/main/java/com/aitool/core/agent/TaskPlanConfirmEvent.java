package com.aitool.core.agent;

/** 计划确认事件（前端展示确认UI，后端等待用户确认） */
public record TaskPlanConfirmEvent(
    String planId,
    int stepsCount
) implements AgentEvent {}
