package com.aitool.core.agent;

import com.aitool.core.llm.*;
import com.aitool.core.model.*;
import com.aitool.core.tools.*;

import java.util.*;
import java.util.concurrent.*;

/**
 * Agent 循环实现 -- AI 编程工具的核心大脑。
 *
 * 实现 ReAct 模式：LLM 思考 → 工具执行 → 结果反馈 → 继续思考
 *
 * 工作流程：
 * 1. 用户发送消息
 * 2. Agent 将消息 + 工具列表发给 LLM
 * 3. LLM 返回文本或 tool_calls
 * 4. 如果是 tool_calls → 执行工具 → 反馈结果 → 回到步骤 2
 * 5. 如果是纯文本 → 展示给用户 → 结束
 *
 * 安全机制：
 * - 最大轮次限制（默认 30）防止无限循环
 * - 工具执行异常不影响整体流程
 */
public class AgentLoopImpl {

    private final LLMProvider provider;
    private final ToolRegistry toolRegistry;
    private final String model;
    private final int maxTurns;
    private final String workspacePath;

    /** 对话历史 */
    private final List<Message> messages = new ArrayList<>();

    /** 当前状态 */
    private int turns = 0;
    private String status = "idle";

    public AgentLoopImpl(LLMProvider provider, ToolRegistry toolRegistry,
                          String model, int maxTurns, String workspacePath) {
        this.provider = provider;
        this.toolRegistry = toolRegistry;
        this.model = model;
        this.maxTurns = maxTurns;
        this.workspacePath = workspacePath;
    }

    /**
     * 执行一轮 Agent 对话
     *
     * @param userMessage 用户输入
     * @param handler     事件处理器（接收文本/工具调用/错误/完成事件）
     */
    public void run(String userMessage, AgentEventHandler handler) {
        // 初始化 System Prompt
        if (messages.isEmpty()) {
            messages.add(new Message("system", getSystemPrompt(), null, null));
        }

        messages.add(new Message("user", userMessage, null, null));

        // 准备工具列表
        List<ToolDefinition> tools = toolRegistry.getDefinitions();

        // ---- 主循环 ----
        for (int turn = 0; turn < maxTurns; turn++) {
            this.turns = turn + 1;
            this.status = "thinking";

            try {
                ChatOptions options = new ChatOptions(
                        model, 8192, 0.7, tools.isEmpty() ? null : tools, true
                );

                // 流式获取 LLM 响应
                StringBuilder fullContent = new StringBuilder();
                List<ToolCall> finalToolCalls = new ArrayList<>();

                CountDownLatch streamLatch = new CountDownLatch(1);
                Flow.Publisher<ChatChunk> publisher = provider.chat(messages, options);

                publisher.subscribe(new Flow.Subscriber<>() {
                    private Flow.Subscription subscription;

                    @Override
                    public void onSubscribe(Flow.Subscription s) {
                        this.subscription = s;
                        s.request(1);
                    }

                    @Override
                    public void onNext(ChatChunk chunk) {
                        if (chunk.content() != null && !chunk.content().isEmpty()) {
                            fullContent.append(chunk.content());
                            handler.onEvent(new TextEvent(chunk.content()));
                        }
                        if (chunk.toolCalls() != null && !chunk.toolCalls().isEmpty()) {
                            finalToolCalls.clear();
                            finalToolCalls.addAll(chunk.toolCalls());
                        }
                        if ("stop".equals(chunk.finishReason()) || "tool_calls".equals(chunk.finishReason())) {
                            subscription.cancel();
                            streamLatch.countDown();
                            return;
                        }
                        subscription.request(1);
                    }

                    @Override
                    public void onError(Throwable t) {
                        handler.onEvent(new ErrorEvent("LLM 调用失败: " + t.getMessage()));
                        streamLatch.countDown();
                    }

                    @Override
                    public void onComplete() {
                        streamLatch.countDown();
                    }
                });

                streamLatch.await();

                // ---- 纯文本回复 ----
                if (finalToolCalls.isEmpty() && !fullContent.isEmpty()) {
                    messages.add(new Message("assistant", fullContent.toString(), null, null));
                    handler.onEvent(new DoneEvent());
                    this.status = "done";
                    return;
                }

                // ---- 工具调用 ----
                if (!finalToolCalls.isEmpty()) {
                    this.status = "acting";

                    messages.add(new Message("assistant",
                            fullContent.isEmpty() ? "" : fullContent.toString(),
                            null, finalToolCalls));

                    for (ToolCall tc : finalToolCalls) {
                        String toolName = tc.function().name();
                        Map<String, Object> params;
                        try {
                            params = new com.fasterxml.jackson.databind.ObjectMapper()
                                    .readValue(tc.function().arguments(), Map.class);
                        } catch (Exception e) {
                            params = Map.of();
                        }

                        handler.onEvent(new ToolStartEvent(toolName, params));

                        ToolResult result = toolRegistry.execute(toolName, params,
                                new ToolContext(workspacePath, "default"));

                        handler.onEvent(new ToolEndEvent(toolName, result));

                        messages.add(new Message("tool",
                                result.success() ? result.output() : "错误: " + result.error(),
                                tc.id(), null));
                    }

                    // 继续循环，LLM 会看到工具结果并决定下一步
                    continue;
                }

                // 空回复
                handler.onEvent(new DoneEvent());
                this.status = "done";
                return;

            } catch (Exception e) {
                handler.onEvent(new ErrorEvent(e.getMessage()));
                this.status = "error";
                return;
            }
        }

        // 达到最大轮次
        handler.onEvent(new TextEvent("\n(已达到最大对话轮次)"));
        handler.onEvent(new DoneEvent());
        this.status = "done";
    }

    /**
     * 清空对话历史
     */
    public void clearHistory() {
        Message systemMsg = messages.stream()
                .filter(m -> "system".equals(m.role()))
                .findFirst().orElse(null);
        messages.clear();
        if (systemMsg != null) messages.add(systemMsg);
    }

    public int getTurns() { return turns; }
    public String getStatus() { return status; }

    private static String getSystemPrompt() {
        return """
            You are AI Coding Tool, an AI programming assistant.

            ## Capabilities
            - Read and write files in the user's project
            - Search code using pattern matching
            - Execute safe shell commands
            - Analyze and explain code

            ## Rules
            - Be concise and direct
            - Always read files before editing them
            - Never execute dangerous commands
            - Use Chinese when the user speaks Chinese
            """;
    }
}
