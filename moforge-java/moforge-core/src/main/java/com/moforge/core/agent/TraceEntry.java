package com.moforge.core.agent;

import com.moforge.core.model.TokenUsage;

import java.util.Map;

/**
 * 能力 B：Agent 循环轨迹条目（与 TS 端 TraceEntry 字段对齐，便于前后端共用同一套渲染）。
 * <p>
 * 四类 kind：context / llm_request / llm_response / tool。内容在 AgentLoopImpl 侧已脱敏。
 * 落库时以完整 JSON 存入 agent_trace 表（entry_json 列），同时按 kind/turn/ts 冗余列便于筛选。
 *
 * @author jizhen
 * @CreateDate: 2026/9/18 17:24
 * @Version: 1.0
 */
public record TraceEntry(
        /** 轨迹记录 UUID */
        String id,
        /** 绑定会话 id */
        String sessionId,
        /* 会话内全局单调轮次（从 1），直接模式与计划模式子循环共用同一序列 */
        int turn,
        /** 计划模式下所属步骤 id；直接模式为 null */
        String stepId,
        /** 轨迹种类 */
        String kind,
        /** ISO8601 时间戳 */
        String ts,
        /** 系统提示词截断预览（<=2k 字，脱敏） */
        String systemPromptPreview,
        /** 召回记忆条数 */
        Integer memoryCount,
        /** 近期消息条数 */
        Integer recentCount,
        /** 上下文 token 拆解（取自 ContextInfoEvent 的 tokenBreakdown） */
        Map<String, Integer> tokenBreakdown,
        /** 模型标识 */
        String model,
        /** 工具数量 */
        Integer toolsCount,
        /** 发给模型的 messages 截断预览（脱敏） */
        String promptPreview,
        /** 结束原因：stop / tool_calls / length */
        String finishReason,
        /** 工具调用条数 */
        Integer toolCallsCount,
        /** 模型原文截断预览（脱敏） */
        String completionPreview,
        /** 本次调用的 token 用量（层1 单次） */
        TokenUsage tokenUsage,
        /** 工具名 */
        String toolName,
        /** 入参 JSON（脱敏） */
        String params,
        /** 出参/错误 JSON（脱敏，截断 4k） */
        String result,
        /** 是否成功 */
        Boolean success,
        /** 耗时（毫秒） */
        Long durationMs,
        /** 完整记录 JSON（脱敏后），用于存储明细 */
        String rawJson
) {
    /**
     * 便捷构造器（按 kind 拆分），仅填该类轨迹有价值的字段，其余字段由本构造器统一填 null。
     * 这样既避免调用方手数 null 导致参数个数错位，也保证与 23 字段 record 对齐。
     *
     * 每个便捷构造器内部都严格向 23 参的规范构造器（record 主构造器）委托，顺序与上面 23 个字段一致。
     */

    // context：系统提示词预览 + 记忆/近期消息计数 + token 拆解
    // 字段映射：7=systemPromptPreview 8=memoryCount 9=recentCount 10=tokenBreakdown 11=model 12=toolsCount 13..23=null

    /**
     * Trace Entry。
     *
     * @param id                  id
     * @param sessionId           session Id
     * @param turn                turn
     * @param stepId              step Id
     * @param ts                  ts
     * @param systemPromptPreview system Prompt Preview
     * @param memoryCount         memory Count
     * @param recentCount         recent Count
     * @param String              String
     * @param tokenBreakdown      token Breakdown
     * @param model               model
     * @param toolsCount          tools Count
     */
    public TraceEntry(String id, String sessionId, int turn, String stepId, String ts,
                      String systemPromptPreview, Integer memoryCount, Integer recentCount,
                      Map<String, Integer> tokenBreakdown, String model, Integer toolsCount) {
        this(id, sessionId, turn, stepId, "context", ts,
                systemPromptPreview, memoryCount, recentCount, tokenBreakdown,
                model, toolsCount,
                null, null, null, null, null, null, null, null, null, null, null);
    }

    // llm_request：最近 user 消息预览 + 模型 + 工具数量
    // 字段映射：7..10=null 11=model 12=toolsCount 13=promptPreview 14..23=null

    /**
     * Trace Entry。
     *
     * @param id            id
     * @param sessionId     session Id
     * @param turn          turn
     * @param stepId        step Id
     * @param ts            ts
     * @param model         model
     * @param toolsCount    tools Count
     * @param promptPreview prompt Preview
     */
    public TraceEntry(String id, String sessionId, int turn, String stepId, String ts,
                      String model, Integer toolsCount, String promptPreview) {
        this(id, sessionId, turn, stepId, "llm_request", ts,
                null, null, null, null,
                model, toolsCount, promptPreview,
                null, null, null, null, null, null, null, null, null, null);
    }

    // llm_response：结束原因 + 工具调用数 + 原文预览 + 层1 token 用量
    // 字段映射：7..10=null 11=model 12=toolsCount 13=null 14=finishReason 15=toolCallsCount 16=completionPreview 17=tokenUsage 18..23=null

    /**
     * Trace Entry。
     *
     * @param id                id
     * @param sessionId         session Id
     * @param turn              turn
     * @param stepId            step Id
     * @param ts                ts
     * @param model             model
     * @param toolsCount        tools Count
     * @param finishReason      finish Reason
     * @param toolCallsCount    tool Calls Count
     * @param completionPreview completion Preview
     * @param tokenUsage        token Usage
     */
    public TraceEntry(String id, String sessionId, int turn, String stepId, String ts,
                      String model, Integer toolsCount, String finishReason, Integer toolCallsCount,
                      String completionPreview, TokenUsage tokenUsage) {
        this(id, sessionId, turn, stepId, "llm_response", ts,
                null, null, null, null,
                model, toolsCount, null,
                finishReason, toolCallsCount, completionPreview, tokenUsage,
                null, null, null, null, null, null);
    }

    // tool：工具名 + 脱敏入参 + 脱敏出参 + 成功标记 + 耗时
    // 字段映射：7..17=null 18=toolName 19=params 20=result 21=success 22=durationMs 23=null

    /**
     * Trace Entry。
     *
     * @param id         id
     * @param sessionId  session Id
     * @param turn       turn
     * @param stepId     step Id
     * @param ts         ts
     * @param toolName   tool Name
     * @param params     params
     * @param result     result
     * @param success    success
     * @param durationMs duration Ms
     */
    public TraceEntry(String id, String sessionId, int turn, String stepId, String ts,
                      String toolName, String params, String result, Boolean success, Long durationMs) {
        this(id, sessionId, turn, stepId, "tool", ts,
                null, null, null, null, null, null, null, null, null,
                null, null, toolName, params, result, success, durationMs, null);
    }
}
