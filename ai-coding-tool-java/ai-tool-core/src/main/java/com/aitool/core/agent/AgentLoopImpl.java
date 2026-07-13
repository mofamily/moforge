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
import com.aitool.core.memory.MemoryRetriever;
import com.aitool.core.planning.ExecutionPlan;
import com.aitool.core.planning.PlanStep;

import java.nio.file.Path;
import java.util.*;
import java.util.concurrent.*;
import java.util.stream.Collectors;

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

    /** LLM 服务提供者（流式对话与 token 计数） */
    private final LLMProvider provider;
    /** 工具注册表：持有全部本地工具与 MCP 代理工具 */
    private final ToolRegistry toolRegistry;
    /** 使用的模型标识 */
    private final String model;
    /** 单次会话允许的最大 ReAct 轮次，防止无限循环 */
    private final int maxTurns;
    /** 上下文窗口 token 上限，超出后触发历史裁剪 */
    private final int maxContextTokens;
    /** 单次工具调用超时（毫秒），超时视为执行失败 */
    private final long toolTimeoutMs;
    /** 工作区根路径，工具在此范围内读写文件 */
    private final String workspacePath;

    /** 对话历史 */
    private final List<Message> messages = new ArrayList<>();

    /** 当前状态 */
    private int turns = 0;
    /** 状态标识：idle/thinking/acting/planning/done/error */
    private String status = "idle";
    /** 从 .aitoolrc 解析出的项目行为规则，注入系统提示词 */
    private String projectRules = null;
    /** 解析后的 .aitoolrc 配置（行为、允许命令/路径等） */
    private AitoolrcConfig aitoolrc = null;
    /** 项目上下文管理器：加载规则、检测项目类型 */
    private final ProjectContextManager projectContext;
    /** MCP 管理器：懒加载并注册外部 MCP 工具（失败不致命） */
    private McpManager mcpManager = null;
    /** RAG 服务：可选，用于历史对话检索增强 */
    private RagService ragService = null;
    /** 记忆检索器：基于 RAG 的主题记忆召回 */
    private MemoryRetriever memoryRetriever = null;
    /** 上下文编排器：构建项目上下文与对话线程摘要 */
    private final ContextComposer contextComposer = new ContextComposer();
    /** 计划记录器：可选，用于任务/步骤/工具调用落库 */
    private PlanRecorder planRecorder = null;
    /** 当前会话 ID：关联持久化的计划与步骤 */
    private String sessionId = null;

    private static final int DEFAULT_MAX_CONTEXT_TOKENS = 8192;
    private static final long DEFAULT_TOOL_TIMEOUT_MS = 120_000;

    /**
     * 构造 Agent 循环（使用默认上下文 token 上限）。
     *
     * @param provider       LLM 服务提供者
     * @param toolRegistry   工具注册表
     * @param model          模型标识
     * @param maxTurns       最大轮次
     * @param workspacePath  工作区路径
     */
    public AgentLoopImpl(LLMProvider provider, ToolRegistry toolRegistry,
                          String model, int maxTurns, String workspacePath) {
        this(provider, toolRegistry, model, maxTurns, DEFAULT_MAX_CONTEXT_TOKENS, workspacePath);
    }

    /**
     * 构造 Agent 循环（使用默认工具超时）。
     *
     * @param provider         LLM 服务提供者
     * @param toolRegistry     工具注册表
     * @param model            模型标识
     * @param maxTurns         最大轮次
     * @param maxContextTokens 上下文 token 上限
     * @param workspacePath    工作区路径
     */
    public AgentLoopImpl(LLMProvider provider, ToolRegistry toolRegistry,
                          String model, int maxTurns, int maxContextTokens, String workspacePath) {
        this(provider, toolRegistry, model, maxTurns, maxContextTokens, DEFAULT_TOOL_TIMEOUT_MS, workspacePath);
    }

    /**
     * 全参构造 Agent 循环。
     *
     * @param provider         LLM 服务提供者
     * @param toolRegistry     工具注册表
     * @param model            模型标识
     * @param maxTurns         最大轮次
     * @param maxContextTokens 上下文 token 上限
     * @param toolTimeoutMs    工具调用超时（毫秒）
     * @param workspacePath    工作区路径
     */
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

    /** 计划确认回调 */
    private ConfirmationCallback planConfirmationCallback;

    /**
     * 设置工具确认回调 (危险操作需要用户手动批准)
     */
    public void setConfirmationCallback(ConfirmationCallback callback) {
        toolRegistry.setConfirmationCallback(callback);
    }

    /**
     * 设置计划确认回调 (计划生成后等待用户确认)
     */
    public void setPlanConfirmationCallback(ConfirmationCallback callback) {
        this.planConfirmationCallback = callback;
    }

    /**
     * 设置 RAG 服务 (可选，用于对话记忆检索)
     */
    public void setRagService(RagService ragService) {
        this.ragService = ragService;
        this.memoryRetriever = ragService != null ? new MemoryRetriever(ragService) : null;
    }

    /** 设置计划记录器（可选，用于任务持久化） */
    public void setPlanRecorder(PlanRecorder planRecorder) {
        this.planRecorder = planRecorder;
    }

    /** 设置当前会话 ID（用于任务持久化关联） */
    public void setSessionId(String sessionId) {
        this.sessionId = sessionId;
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
            messages.add(new Message("system", buildSystemPrompt(projectRules), null, null));
        }

        // 主题相关记忆（先检索历史，再记录当前消息，避免把当前消息也算进记忆）
        String topicMemory = "";
        if (memoryRetriever != null) {
            List<String> topicMem = memoryRetriever.retrieveByTopic(userMessage, 3);
            if (!topicMem.isEmpty()) {
                StringBuilder memSb = new StringBuilder();
                memSb.append("【相关主题记忆】\n");
                for (String m : topicMem) memSb.append("- ").append(m).append("\n");
                topicMemory = memSb.toString();
            }
            memoryRetriever.remember(UUID.randomUUID().toString(), userMessage);
        }
        String augmentedMessage = augmentWithRag(userMessage);
        if (!topicMemory.isEmpty()) {
            augmentedMessage = topicMemory + "\n" + augmentedMessage;
        }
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
                    String finalReply = new PostProcessor().process(fullContent.toString());
                    messages.add(new Message("assistant", finalReply, null, null));
                    indexTurn(userMessage, finalReply);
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
                        // 异步执行工具并在超时后降级为失败结果，避免单个工具卡死整个循环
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

    /**
     * 把一个 MCP 代理工具注册到本地工具注册表。
     *
     * @param toolMap 来自 MCP 服务器的工具描述（含 name/description/handler）
     */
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

    /** @return 已执行的轮次数（从 1 开始） */
    public int getTurns() { return turns; }
    /** @return 当前状态标识（idle/thinking/acting/planning/done/error） */
    public String getStatus() { return status; }

    /**
     * 按计划逐步执行任务。
     *
     * 对应 TS 端 AgentLoop.executePlan()，实现相同的逐步执行逻辑：
     * 1. 发出 task_plan 事件
     * 2. 发出 task_plan_confirm 事件并等待用户确认
     * 3. 逐步执行每个步骤
     * 4. 每步独立 ReAct 子循环
     */
    public void executePlan(String userMessage, ExecutionPlan plan, AgentEventHandler handler) {
        if (messages.isEmpty()) {
            if (projectRules == null) {
                aitoolrc = projectContext.loadAitoolrc();
                projectRules = aitoolrc != null ? aitoolrc.behavior : null;
            }
            if (aitoolrc != null) {
                if (aitoolrc.allowedCommands != null) {
                    for (String cmd : aitoolrc.allowedCommands) SecurityManager.addAllowedCommand(cmd);
                }
                if (aitoolrc.allowedPaths != null) {
                    for (String p : aitoolrc.allowedPaths) SecurityManager.addAllowedPath(p);
                }
            }
            projectContext.detectProject();
            messages.add(new Message("system", buildSystemPrompt(projectRules), null, null));
        }

        this.status = "planning";

        // 发出 task_plan 事件
        List<TaskPlanEvent.TaskStepInfo> stepInfos = new ArrayList<>();
        for (PlanStep s : plan.getSteps()) {
            stepInfos.add(new TaskPlanEvent.TaskStepInfo(
                s.getId(), s.getIndex(), s.getDescription(), s.getExpectedOutcome(),
                s.getSafety(), s.getComplexity(), s.getDependencies()
            ));
        }
        handler.onEvent(new TaskPlanEvent(plan.getId(), stepInfos));

        // G7: 持久化计划与全部步骤
        if (planRecorder != null) {
            planRecorder.recordPlan(plan.getId(), sessionId, userMessage, plan.getSteps().size());
            for (PlanStep s : plan.getSteps()) {
                planRecorder.recordStep(s.getId(), plan.getId(), s.getIndex(),
                    s.getDescription(), s.getDescription(), s.getSafety(), s.getComplexity(),
                    s.getDependencies() != null ? s.getDependencies().toString() : "[]");
            }
        }

        // 计划确认
        if (planConfirmationCallback != null) {
            handler.onEvent(new TaskPlanConfirmEvent(plan.getId(), plan.getSteps().size()));
            boolean approved;
            try {
                approved = planConfirmationCallback.requestApproval("task_plan_confirm",
                    plan.getSteps().size() + " 个步骤，确认执行计划？");
            } catch (Exception e) {
                approved = false;
            }
            if (!approved) {
                handler.onEvent(new TaskDoneEvent(plan.getId(), "cancelled"));
                this.status = "done";
                return;
            }
        }

        // 逐步执行
        for (int i = 0; i < plan.getSteps().size(); i++) {
            PlanStep step = plan.getSteps().get(i);

            // 检查依赖
            if (step.getDependencies() != null && !step.getDependencies().isEmpty()) {
                boolean allMet = step.getDependencies().stream().allMatch(depId ->
                    plan.getSteps().stream().anyMatch(s ->
                        s.getId().equals(depId) && "completed".equals(s.getStatus())
                    )
                );
                if (!allMet) continue;
            }

            handler.onEvent(new TaskStepEvent(plan.getId(), step.getId(), i, "running", null, null));
            step.setStatus("running");
            if (planRecorder != null) planRecorder.updateStep(step.getId(), "running", null, null);

            boolean success = false;
            String lastError = "";

            // ReAct 子循环
            for (int attempt = 0; attempt < 3 && !success; attempt++) {
                try {
                    step.setStatus("running");
                    handler.onEvent(new TaskStepEvent(plan.getId(), step.getId(), i, "running",
                        attempt > 0 ? "第 " + (attempt + 1) + " 次重试: " + lastError : null, null));

                    runSingleStep(step.getDescription(), plan.getId(), step.getId(), handler);
                    success = true;
                    step.setStatus("completed");
                    handler.onEvent(new TaskStepEvent(plan.getId(), step.getId(), i, "completed",
                        attempt > 0 ? "第 " + (attempt + 1) + " 次重试成功" : null,
                        "步骤完成"));
                    if (planRecorder != null) planRecorder.updateStep(step.getId(), "completed", "步骤完成", null);
                } catch (Exception e) {
                    lastError = e.getMessage();
                    step.setStatus("failed");
                }
            }

            if (!success) {
                step.setStatus("failed");
                handler.onEvent(new TaskStepEvent(plan.getId(), step.getId(), i, "failed",
                    "重试 3 次后失败: " + lastError, null));
                if (planRecorder != null) planRecorder.updateStep(step.getId(), "failed", null, lastError);
            }
        }

        handler.onEvent(new TaskDoneEvent(plan.getId(), "completed"));
        this.status = "done";
    }

    /**
     * 将工具调用的 arguments(JSON 字符串)解析为参数 Map。
     *
     * <p>解析失败时返回空 Map，避免单个工具参数错误阻断整轮循环。</p>
     *
     * @param tc 工具调用
     * @return 参数键值对，解析失败则为空
     */
    @SuppressWarnings("unchecked")
    private static Map<String, Object> parseToolParams(ToolCall tc) {
        try {
            return new com.fasterxml.jackson.databind.ObjectMapper()
                    .readValue(tc.function().arguments(), Map.class);
        } catch (Exception e) {
            return Map.of();
        }
    }

    /**
     * 构建基础系统提示词（能力说明 + 规则）。
     *
     * <p>若传入项目特定规则则追加到末尾，使模型遵循仓库级约束。</p>
     *
     * @param projectRules 项目级规则文本，可为空
     * @return 完整系统提示词
     */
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

    /**
     * 使用 ContextComposer 构建增强版系统提示词（含项目上下文和对话线程摘要）。
     */
    private String buildSystemPrompt(String projectRules) {
        return getSystemPrompt(projectRules)
            + buildProjectContext()
            + buildThreadSummary();
    }

    /**
     * 探测工作区项目信息（语言/框架/构建工具等）并拼成提示词片段。
     *
     * <p>探测失败时返回空串，上下文缺失不应阻断主流程。</p>
     *
     * @return 项目上下文提示词片段，无有效信息则为空
     */
    private String buildProjectContext() {
        try {
            var dir = new java.io.File(workspacePath);
            String[] fileNames = dir.list();
            if (fileNames == null || fileNames.length == 0) return "";
            ContextComposer.ProjectInfo info = contextComposer.detectProject(
                workspacePath, Arrays.asList(fileNames));
            if (info.language == null && info.framework == null) return "";
            StringBuilder sb = new StringBuilder("\n## Project Context\n");
            sb.append("Workspace: ").append(workspacePath).append("\n");
            if (info.language != null) sb.append("Language: ").append(info.language).append("\n");
            if (info.framework != null) sb.append("Framework: ").append(info.framework).append("\n");
            if (info.buildTool != null) sb.append("Build tool: ").append(info.buildTool).append("\n");
            if (info.packageManager != null) sb.append("Package manager: ").append(info.packageManager).append("\n");
            return sb.toString();
        } catch (Exception ignored) { return ""; }
    }

    /**
     * 用 ContextComposer 对历史消息做线程摘要，生成对话回顾片段。
     *
     * <p>仅在历史足够长（>=4 条）时生成；异常时返回空串。</p>
     *
     * @return 对话历史摘要提示词片段，无需摘要则为空
     */
    private String buildThreadSummary() {
        if (messages.size() < 4) return "";
        try {
            List<String> texts = messages.stream()
                .filter(m -> m.role() != null && !"system".equals(m.role()))
                .map(m -> Objects.toString(m.content(), ""))
                .collect(Collectors.toList());
            if (texts.isEmpty()) return "";
            List<ContextComposer.ThreadSummary> summaries = contextComposer.summarizeThreads(texts, turns);
            if (summaries.isEmpty()) return "";
            StringBuilder sb = new StringBuilder("\n## Conversation History\n");
            for (ContextComposer.ThreadSummary ts : summaries) {
                sb.append("- ").append(ts.brief).append("\n");
            }
            return sb.toString();
        } catch (Exception ignored) { return ""; }
    }

    /**
     * 执行单步骤的 ReAct 子循环。
     *
     * 将步骤描述作为子目标发给 LLM，运行最多 10 轮的 ReAct 循环。
     */
    private void runSingleStep(String stepGoal, String planId, String stepId, AgentEventHandler handler) {
        String augmentedMessage = augmentWithRag(stepGoal);
        messages.add(new Message("user", augmentedMessage, null, null));

        List<ToolDefinition> tools = toolRegistry.getDefinitions();

        for (int turn = 0; turn < 10; turn++) {
            try {
                int estimated = provider.countTokens(messages, model);
                if (estimated > maxContextTokens * 0.85) trimMessages();

                ChatOptions options = new ChatOptions(model, 4096, 0.7,
                    tools.isEmpty() ? null : tools, true);

                StringBuilder fullContent = new StringBuilder();
                List<ToolCall> finalToolCalls = new ArrayList<>();
                CountDownLatch streamLatch = new CountDownLatch(1);
                Flow.Publisher<ChatChunk> publisher = provider.chat(messages, options);

                publisher.subscribe(new Flow.Subscriber<>() {
                    private Flow.Subscription subscription;
                    public void onSubscribe(Flow.Subscription s) { this.subscription = s; s.request(1); }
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
                    public void onError(Throwable t) {
                        handler.onEvent(new ErrorEvent("步骤执行失败: " + t.getMessage()));
                        streamLatch.countDown();
                    }
                    public void onComplete() { streamLatch.countDown(); }
                });

                streamLatch.await();

                if (finalToolCalls.isEmpty() && !fullContent.isEmpty()) {
                    String finalReply = new PostProcessor().process(fullContent.toString());
                    messages.add(new Message("assistant", finalReply, null, null));
                    indexTurn(stepGoal, finalReply);
                    return;
                }

                if (!finalToolCalls.isEmpty()) {
                    messages.add(new Message("assistant",
                        fullContent.isEmpty() ? "" : fullContent.toString(), null, finalToolCalls));

                    for (ToolCall tc : finalToolCalls) {
                        String toolName = tc.function().name();
                        Map<String, Object> params = parseToolParams(tc);
                        handler.onEvent(new ToolStartEvent(toolName, params));

                        ToolResult result;
                        // 异步执行工具并在超时后降级为失败结果，避免单个工具卡死整个循环
                        try {
                            result = CompletableFuture
                                .supplyAsync(() -> toolRegistry.execute(toolName, params,
                                    new ToolContext(workspacePath, "default")))
                                .orTimeout(toolTimeoutMs, TimeUnit.MILLISECONDS)
                                .join();
                        } catch (CompletionException e) {
                            var cause = e.getCause();
                            result = new ToolResult(false, "",
                                cause != null ? cause.getMessage() : "工具执行超时");
                        } catch (Exception e) {
                            result = new ToolResult(false, "", "工具执行异常: " + e.getMessage());
                        }

                        handler.onEvent(new ToolEndEvent(toolName, result));
                        SecurityManager.logOperation(toolName, params.toString(),
                            result.success(), result.success() ? result.output() : result.error());
                        // G7: 记录步骤内工具调用
                        if (planRecorder != null) {
                            planRecorder.recordToolCall(null, stepId, planId, toolName,
                                    params.toString(),
                                    result.success() ? result.output() : result.error(),
                                    result.success() ? "success" : "error", null);
                        }
                        messages.add(new Message("tool",
                            result.success() ? result.output() : "错误: " + result.error(), tc.id(), null));
                    }
                    continue;
                }

                return;
            } catch (Exception e) {
                throw new RuntimeException("步骤执行异常: " + e.getMessage(), e);
            }
        }
    }
}
