package com.aitool.core.agent;

import com.aitool.core.llm.*;
import com.aitool.core.model.*;
import com.aitool.core.tools.*;
import com.aitool.core.context.ProjectContextManager;
import com.aitool.core.context.ProjectContextManager.AitoolrcConfig;
import com.aitool.core.context.ContextComposer;
import com.aitool.core.mcp.McpManager;
import com.aitool.core.security.SecurityManager;
import com.aitool.core.rag.RagService;

import java.nio.file.Path;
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
 * - Token 自动裁剪：超出上下文窗口时智能裁剪历史消息
 */
public class AgentLoopImpl {

    private final LLMProvider provider;
    private final ToolRegistry toolRegistry;
    private final String model;
    private final int maxTurns;
    private final int maxContextTokens;
    private final long toolTimeoutMs;
    private final String workspacePath;

    /** 对话历史 */
    private final List<Message> messages = new ArrayList<>();

    /** 当前状态 */
    private int turns = 0;
    private String status = "idle";
    private String projectRules = null;
    private AitoolrcConfig aitoolrc = null;
    private final ProjectContextManager projectContext;
    private McpManager mcpManager = null;
    private RagService ragService = null;
    private final ContextComposer contextComposer = new ContextComposer();

    private static final int DEFAULT_MAX_CONTEXT_TOKENS = 8192;
    private static final long DEFAULT_TOOL_TIMEOUT_MS = 120_000;

    public AgentLoopImpl(LLMProvider provider, ToolRegistry toolRegistry,
                          String model, int maxTurns, String workspacePath) {
        this(provider, toolRegistry, model, maxTurns, DEFAULT_MAX_CONTEXT_TOKENS, workspacePath);
    }

    public AgentLoopImpl(LLMProvider provider, ToolRegistry toolRegistry,
                          String model, int maxTurns, int maxContextTokens, String workspacePath) {
        this(provider, toolRegistry, model, maxTurns, maxContextTokens, DEFAULT_TOOL_TIMEOUT_MS, workspacePath);
    }

    public AgentLoopImpl(LLMProvider provider, ToolRegistry toolRegistry,
                          String model, int maxTurns, int maxContextTokens,
                          long toolTimeoutMs, String workspacePath) {
        this.provider = provider;
        this.toolRegistry = toolRegistry;
        this.model = model;
        this.maxTurns = maxTurns;
        this.maxContextTokens = maxContextTokens;
        this.toolTimeoutMs = toolTimeoutMs;
        this.workspacePath = workspacePath;
        this.projectContext = new ProjectContextManager(Path.of(workspacePath));
    }

    /**
     * 设置工具确认回调 (危险操作需要用户手动批准)
     */
    public void setConfirmationCallback(ConfirmationCallback callback) {
        toolRegistry.setConfirmationCallback(callback);
    }

    /**
     * 设置 RAG 服务 (可选，用于对话记忆检索)
     */
    public void setRagService(RagService ragService) {
        this.ragService = ragService;
    }

    /**
     * 智能裁剪消息历史，确保不超出 token 限制。
     *
     * 裁剪策略：
     * 1. 始终保留 System Prompt
     * 2. 从最新往旧保留消息，直到接近 token 上限
     * 3. 保留 85% 给上下文，15% 给 LLM 输出
     */
    private void trimMessages() {
        Message systemMsg = messages.stream()
                .filter(m -> "system".equals(m.role()))
                .findFirst().orElse(null);

        int currentTokens = systemMsg != null
                ? provider.countTokens(List.of(systemMsg), model) : 0;

        List<Message> keep = new ArrayList<>();
        if (systemMsg != null) keep.add(systemMsg);

        List<Message> nonSystem = messages.stream()
                .filter(m -> !"system".equals(m.role()))
                .toList();

        List<Message> reversed = new ArrayList<>();
        for (int i = nonSystem.size() - 1; i >= 0; i--) {
            Message msg = nonSystem.get(i);
            int estimated = provider.countTokens(List.of(msg), model);
            if (currentTokens + estimated > maxContextTokens * 0.85) {
                break;
            }
            reversed.add(msg);
            currentTokens += estimated;
        }

        for (int i = reversed.size() - 1; i >= 0; i--) {
            keep.add(reversed.get(i));
        }

        messages.clear();
        messages.addAll(keep);
    }

    /**
     * 执行一轮 Agent 对话
     *
     * @param userMessage 用户输入
     * @param handler     事件处理器（接收文本/工具调用/错误/完成事件）
     */
    public void run(String userMessage, AgentEventHandler handler) {
        // 初始化 System Prompt + 项目规则 + 安全配置
        if (messages.isEmpty()) {
            if (projectRules == null) {
                aitoolrc = projectContext.loadAitoolrc();
                projectRules = aitoolrc != null ? aitoolrc.behavior : null;
            }
            // 安全规则自定义：从 .aitoolrc 注入额外允许的命令和路径
            if (aitoolrc != null) {
                if (aitoolrc.allowedCommands != null) {
                    for (String cmd : aitoolrc.allowedCommands) {
                        SecurityManager.addAllowedCommand(cmd);
                    }
                }
                if (aitoolrc.allowedPaths != null) {
                    for (String p : aitoolrc.allowedPaths) {
                        SecurityManager.addAllowedPath(p);
                    }
                }
            }

            // MCP 服务器发现与工具注册
            if (mcpManager == null) {
                mcpManager = new McpManager();
                try {
                    // 从 .aitoolrc 或 project rules 中加载 MCP 配置
                    String rulesContent = projectContext.loadProjectRules();
                    if (rulesContent != null && !rulesContent.isEmpty()) {
                        Map<String, String> mcpConfigs = McpManager.parseMcpServers(rulesContent);
                        if (!mcpConfigs.isEmpty()) {
                            List<String> connected = mcpManager.connectAll(mcpConfigs);
                            if (!connected.isEmpty()) {
                                List<Map<String, Object>> proxyTools = mcpManager.getProxyTools();
                                for (Map<String, Object> toolMap : proxyTools) {
                                    registerMcpTool(toolMap);
                                }
                            }
                        }
                    }
                } catch (Exception ignored) { /* MCP init failure is non-fatal */ }
            }

            projectContext.detectProject();
            messages.add(new Message("system", getSystemPrompt(projectRules), null, null));
        }

        String augmentedMessage = augmentWithRag(userMessage);
        messages.add(new Message("user", augmentedMessage, null, null));

        // 准备工具列表
        List<ToolDefinition> tools = toolRegistry.getDefinitions();

        // ---- 主循环 ----
        for (int turn = 0; turn < maxTurns; turn++) {
            this.turns = turn + 1;
            this.status = "thinking";

            // Token 检查与裁剪：超出限制时保留最新消息
            int estimated = provider.countTokens(messages, model);
            if (estimated > maxContextTokens * 0.85) {
                trimMessages();
            }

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
                            handler.onEvent(new TextEvent(filterCredentials(chunk.content())));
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
                    indexTurn(userMessage, fullContent.toString());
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
                        Map<String, Object> params = parseToolParams(tc);

                        handler.onEvent(new ToolStartEvent(toolName, params));

                        final String fToolName = toolName;
                        final Map<String, Object> finalParams = params;
                        ToolResult result;
                        try {
                            result = CompletableFuture
                                    .supplyAsync(() -> toolRegistry.execute(fToolName, finalParams,
                                            new ToolContext(workspacePath, "default")))
                                    .orTimeout(toolTimeoutMs, TimeUnit.MILLISECONDS)
                                    .join();
                        } catch (CompletionException e) {
                            var cause = e.getCause();
                            result = new ToolResult(false, "",
                                    cause != null ? cause.getMessage() : "工具执行超时 (" + toolTimeoutMs / 1000 + "s)");
                        } catch (Exception e) {
                            result = new ToolResult(false, "",
                                    "工具执行异常: " + e.getMessage());
                        }

                        handler.onEvent(new ToolEndEvent(toolName, result));

                        // 记录操作日志
                        SecurityManager.logOperation(toolName,
                                params.toString(),
                                result.success(),
                                result.success() ? result.output() : result.error());

                        messages.add(new Message("tool",
                                result.success() ? result.output() : "错误: " + result.error(),
                                tc.id(), null));
                    }

                    // 继续循环，LLM 会看到工具结果并决定下一步
                    continue;
                }

                // 空回复
                indexTurn(userMessage, "");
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
        indexTurn(userMessage, "");
        handler.onEvent(new TextEvent(filterCredentials("\n(已达到最大对话轮次)")));
        handler.onEvent(new DoneEvent());
        this.status = "done";
    }

    /** 从 RAG 检索相关历史并增强用户消息 */
    private String augmentWithRag(String message) {
        if (ragService == null || ragService.indexSize() == 0) return message;
        try {
            List<String> relevant = ragService.search(message, 3);
            if (relevant.isEmpty()) return message;
            StringBuilder sb = new StringBuilder();
            sb.append("以下是与当前问题相关的历史对话片段：\n---\n");
            for (int i = 0; i < relevant.size(); i++) {
                sb.append(relevant.get(i)).append("\n---\n");
            }
            sb.append("\n当前问题：").append(message);
            return sb.toString();
        } catch (Exception e) {
            return message;
        }
    }

    /** 将本轮对话索引到 RAG 服务 */
    private void indexTurn(String userMsg, String assistantMsg) {
        if (ragService == null) return;
        try {
            ragService.indexTurn(ragService.turnCount(), userMsg, assistantMsg);
        } catch (Exception ignored) {
            // RAG indexing failure is non-fatal
        }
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

    /** Filter API keys/tokens from LLM output text */
    static String filterCredentials(String text) {
        if (text == null) return null;
        return text
            .replaceAll("sk-[a-zA-Z0-9]{20,}", "[API_KEY_REDACTED]")
            .replaceAll("sk-ant-[a-zA-Z0-9]{20,}", "[API_KEY_REDACTED]")
            .replaceAll("(?i)Bearer\\s+[a-zA-Z0-9\\-_.]{20,}", "Bearer [TOKEN_REDACTED]")
            .replaceAll("ghp_[a-zA-Z0-9]{20,}", "[GITHUB_TOKEN_REDACTED]")
            .replaceAll("glpat-[a-zA-Z0-9\\-_]{20,}", "[GITLAB_TOKEN_REDACTED]")
            .replaceAll("eyJ[a-zA-Z0-9\\-_]{30,}\\." +
                "eyJ[a-zA-Z0-9\\-_]{20,}\\." +
                "[a-zA-Z0-9\\-_]{10,}", "[JWT_REDACTED]");
    }

    /** 获取当前会话的全部消息 (不含 system prompt) */
    public List<Message> getMessages() {
        return new ArrayList<>(messages);
    }

    /** 获取 MCP 管理器（供 CLI 展示状态） */
    public McpManager getMcpManager() {
        return mcpManager;
    }

    @SuppressWarnings("unchecked")
    private void registerMcpTool(Map<String, Object> toolMap) {
        String name = (String) toolMap.get("name");
        String description = (String) toolMap.get("description");
        java.util.function.Function<Map<String, Object>, Map<String, Object>> handler =
                (java.util.function.Function<Map<String, Object>, Map<String, Object>>) toolMap.get("handler");

        Tool tool = new Tool() {
            @Override
            public ToolDefinition definition() {
                return new ToolDefinition(new ToolFunction(name, description,
                        Map.of("type", "object", "properties", Map.of())));
            }
            @Override
            public RiskLevel riskLevel() { return RiskLevel.MODERATE; }
            @Override
            public boolean requiresApproval() { return false; }
            @Override
            public ToolResult execute(Map<String, Object> params, ToolContext ctx) {
                Map<String, Object> result = handler.apply(params);
                boolean success = (boolean) result.get("success");
                String output = (String) result.get("output");
                String error = (String) result.get("error");
                return new ToolResult(success, output, error);
            }
        };
        toolRegistry.register(tool);
    }

    public int getTurns() { return turns; }
    public String getStatus() { return status; }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> parseToolParams(ToolCall tc) {
        try {
            return new com.fasterxml.jackson.databind.ObjectMapper()
                    .readValue(tc.function().arguments(), Map.class);
        } catch (Exception e) {
            return Map.of();
        }
    }

    private static String getSystemPrompt(String projectRules) {
        String prompt = """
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

        if (projectRules != null && !projectRules.isEmpty()) {
            prompt += "\n## Project-Specific Rules\n" + projectRules;
        }

        return prompt;
    }
}
