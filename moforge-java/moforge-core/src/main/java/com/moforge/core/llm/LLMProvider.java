package com.moforge.core.llm;

import com.moforge.core.model.ChatChunk;
import com.moforge.core.model.ChatOptions;
import com.moforge.core.model.ChatResponse;
import com.moforge.core.model.Message;

import java.util.List;
import java.util.concurrent.Flow;

/**
 * LLM Provider 接口 -- AI 编程工具与各种大语言模型通信的抽象层。
 * <p>
 * 设计思想：策略模式（Strategy Pattern）
 * 不同的 LLM 服务商有不同的 API 细节，但都遵循 OpenAI 兼容协议。
 * 通过此接口屏蔽差异，上层 Agent 无需关心用的是哪个模型。
 * <p>
 * 类比 Java 中的数据访问层（DAO）：
 * DAO 接口屏蔽了 MySQL/PostgreSQL 的差异
 * LLMProvider 接口屏蔽了 Qwen/DeepSeek/GLM 的差异
 *
 * @author jizhen
 * @CreateDate: 2026/9/17 03:55
 * @Version: 1.0
 */
public interface LLMProvider {

    /**
     * 流式对话（推荐）。
     * <p>
     * 返回 Flow.Publisher，调用方通过 Flow.Subscriber 订阅数据流。
     * 这是 Java 9+ 的 Reactive Streams 标准 API。
     * <p>
     * 流式响应的好处：
     * - 用户体验好：逐字输出，无需等待完整响应
     * - 可中断：用户可以在中途取消生成
     * - 内存友好：不需要在内存中缓存完整响应
     */
    Flow.Publisher<ChatChunk> chat(List<Message> messages, ChatOptions options);

    /**
     * 非流式对话。
     * <p>
     * 发送请求，等待完整响应后返回。
     * 适用于不需要实时展示的场景。
     */
    ChatResponse chatSync(List<Message> messages, ChatOptions options);

    /**
     * 粗略估算消息的 token 数量。
     *
     * @param messages 消息列表
     * @param model    模型名（不同模型 token 计算方式可能不同）
     * @return 估算的 token 数
     */
    int countTokens(List<Message> messages, String model);

    /**
     * 此 Provider 是否支持 Function Calling（工具调用）。
     * <p>
     * Function Calling 是 AI 编程工具的核心能力：
     * LLM 可以返回结构化的"函数调用"指令，
     * 程序执行后把结果返回给 LLM。
     * <p>
     * 所有 OpenAI 兼容模型（Qwen、DeepSeek、GLM）都支持此功能。
     */
    boolean supportsFunctionCalling();
}
