package com.moforge.core.model;

import java.util.List;

/**
 * 流式响应的单个数据块。
 * <p>
 * SSE 流中每个 data: 行解析为一个 ChatChunk。
 * <p>
 * - content:      本块的文本片段（如 "你", "好"）
 * - toolCalls:    工具调用片段（跨多块聚合），Phase 2 使用
 * - finishReason: 结束原因（stop/tool_calls/length/null）
 * null 表示流还在继续，非 null 表示本轮结束
 * - usage:        本轮 token 用量（仅最终块携带，可能为 null）
 *
 * @author jizhen
 * @CreateDate: 2026/9/18 17:24
 * @Version: 1.0
 */
public record ChatChunk(
        String content,
        List<ToolCall> toolCalls,
        String finishReason,
        TokenUsage usage
) {
}
