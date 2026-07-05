package com.aitool.core.agent;

import java.util.List;
import java.util.Map;

/** 上下文信息事件 */
public record ContextInfoEvent(
    List<String> topicsReferenced,
    List<Integer> turnsRetrieved,
    Map<String, Integer> tokenBreakdown
) implements AgentEvent {}
