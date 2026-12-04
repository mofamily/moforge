package com.moforge.core.model;

import java.util.List;

/**
 * 对话消息。
 * <p>
 * OpenAI 兼容的消息格式：
 * - role:    消息角色（system/user/assistant/tool）
 * - content: 消息内容（字符串或内容块列表）
 * - toolCallId: 工具调用结果关联 ID（role=tool 时使用）
 * - toolCalls: Assistant 返回的工具调用指令
 * <p>
 * 使用 Java Record（Java 14+ 正式特性）：
 * Record 是不可变数据类，自动生成构造函数、equals、hashCode、toString。
 * 类比：Lombok @Value 注解的效果，但这是 Java 语言内置的。
 *
 * @author jizhen
 * @CreateDate: 2026/9/17 03:55
 * @Version: 1.0
 */
public record Message(
        String role,
        Object content,
        String toolCallId,
        List<ToolCall> toolCalls
) {
}
