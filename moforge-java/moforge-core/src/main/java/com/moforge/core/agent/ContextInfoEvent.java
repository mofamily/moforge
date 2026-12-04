package com.moforge.core.agent;

import java.util.List;
import java.util.Map;

/**
 * 上下文信息事件 — 描述本次回复所参考的上下文来源与 token 分布。
 *
 * @param topicsReferenced 引用到的主题列表
 * @param turnsRetrieved   召回所依据的历史轮次序号
 * @param tokenBreakdown   各上下文组成部分的 token 占用统计
 * @author jizhen
 * @CreateDate: 2026/9/17 03:55
 * @Version: 1.0
 */
public record ContextInfoEvent(
        List<String> topicsReferenced,
        List<Integer> turnsRetrieved,
        Map<String, Integer> tokenBreakdown
) implements AgentEvent {
}
