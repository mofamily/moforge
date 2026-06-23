package com.aitool.core.model;

/**
 * 流式响应的单个数据块。
 *
 * SSE 流中每个 data: 行解析为一个 ChatChunk。
 *
 * - content:      本块的文本片段（如 "你", "好"）
 * - toolCalls:    工具调用片段（跨多块聚合），Phase 2 使用
 * - finishReason: 结束原因（stop/tool_calls/length/null）
 *                 null 表示流还在继续，非 null 表示本轮结束
 */
public record ChatChunk(
    String content,
    java.util.List<ToolCall> toolCalls,
    String finishReason
) {}
