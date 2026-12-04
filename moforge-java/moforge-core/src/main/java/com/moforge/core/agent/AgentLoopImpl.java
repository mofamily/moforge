package com.moforge.core.agent;

import com.moforge.core.context.ContextComposer;
import com.moforge.core.context.ProjectContextManager;
import com.moforge.core.context.ProjectContextManager.AitoolrcConfig;
import com.moforge.core.llm.LLMProvider;
import com.moforge.core.mcp.McpManager;
import com.moforge.core.memory.MemoryRetriever;
import com.moforge.core.model.*;
import com.moforge.core.planning.ExecutionPlan;
import com.moforge.core.planning.PlanStep;
import com.moforge.core.rag.RagService;
import com.moforge.core.security.SecurityManager;
import com.moforge.core.tools.ConfirmationCallback;
import com.moforge.core.tools.Tool;
import com.moforge.core.tools.ToolRegistry;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

import java.nio.file.Path;
import java.time.Instant;
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.function.Function;
import java.util.stream.Collectors;

/**
 * Agent 循环实现 -- AI 编程工具的核心大脑。
 * <p>
 * 实现 ReAct 模式：LLM 思考 → 工具执行 → 结果反馈 → 继续思考
 * <p>
 * 工作流程：
 * 1. 用户发送消息
 * 2. Agent 将消息 + 工具列表发给 LLM
 * 3. LLM 返回文本或 tool_calls
 * 4. 如果是 tool_calls → 执行工具 → 反馈结果 → 回到步骤 2
 * 5. 如果是纯文本 → 展示给用户 → 结束
 * <p>
 * 安全机制：
 * - 最大轮次限制（默认 30）防止无限循环
 * - 工具执行异常不影响整体流程
 * - Token 自动裁剪：超出上下文窗口时智能裁剪历史消息
 *
 * @author jizhen
 * @CreateDate: 2026/9/17 03:55
 * @Version: 1.0
 */
public class AgentLoopImpl {

    /**
     * 执行链路日志：串起「注入上下文 → 调用 LLM → 执行工具 → 回灌结果」全过程，便于排障定位卡点。
     * - 关键节点（轮次开始 / LLM 结果 / 工具结果 / 结束 / 异常）用 INFO，默认级别即可见；
     * - 明细（参数、内容片段、token）用 DEBUG，application.yml 的 logging.level.com.moforge=DEBUG 已开启。
     */
    private static final Logger log = LoggerFactory.getLogger(AgentLoopImpl.class);

    /**
     * LLM 服务提供者（流式对话与 token 计数）
     */
    private final LLMProvider provider;
    /**
     * 工具注册表：持有全部本地工具与 MCP 代理工具
     */
    private final ToolRegistry toolRegistry;
    /**
     * 使用的模型标识
     */
    private final String model;
    /**
     * 单次会话允许的最大 ReAct 轮次，防止无限循环
     */
    private final int maxTurns;
    /**
     * 上下文窗口 token 上限，超出后触发历史裁剪
     */
    private final int maxContextTokens;
    /**
     * 单次工具调用超时（毫秒），超时视为执行失败
     */
    private final long toolTimeoutMs;
    /**
     * 工作区根路径，工具在此范围内读写文件
     */
    private final String workspacePath;

    /**
     * 对话历史
     */
    private final List<Message> messages = new ArrayList<>();

    /**
     * 当前状态
     */
    private int turns = 0;
    /**
     * 状态标识：idle/thinking/acting/planning/done/error
     */
    private String status = "idle";
    /**
     * 从 .aitoolrc 解析出的项目行为规则，注入系统提示词
     */
    private String projectRules = null;
    /**
     * 解析后的 .aitoolrc 配置（行为、允许命令/路径等）
     */
    private AitoolrcConfig aitoolrc = null;
    /**
     * 项目上下文管理器：加载规则、检测项目类型
     */
    private final ProjectContextManager projectContext;
    /**
     * MCP 管理器：懒加载并注册外部 MCP 工具（失败不致命）
     */
    private McpManager mcpManager = null;
    /**
     * RAG 服务：可选，用于历史对话检索增强
     */
    private RagService ragService = null;
    /**
     * 记忆检索器：基于 RAG 的主题记忆召回
     */
    private MemoryRetriever memoryRetriever = null;
    /**
     * 上下文编排器：构建项目上下文与对话线程摘要
     */
    private final ContextComposer contextComposer = new ContextComposer();
    /**
     * 计划记录器：可选，用于任务/步骤/工具调用落库
     */
    private PlanRecorder planRecorder = null;
    /**
     * 当前会话 ID：关联持久化的计划与步骤
     */
    private String sessionId = null;

    /**
     * 能力 B：轨迹全局单调轮次序列（直接模式与计划模式子循环共用同一序列，从 1 递增）
     */
    private final AtomicInteger traceTurnSeq =
            new AtomicInteger(0);
    /**
     * 能力 B：最近一次检索到的主题记忆条数（用于 context 轨迹的 memoryCount 字段）
     */
    private int lastMemoryCount = 0;
    /**
     * 单轮上下文 token 上限默认值（超出触发压缩/截断）
     */

    private static final int DEFAULT_MAX_CONTEXT_TOKENS = 8192;
    /**
     * 单次工具执行的超时时间（毫秒），超时判定失败
     */
    private static final long DEFAULT_TOOL_TIMEOUT_MS = 120_000;

    /**
     * 构造 Agent 循环（使用默认上下文 token 上限）。
     *
     * @param provider      LLM 服务提供者
     * @param toolRegistry  工具注册表
     * @param model         模型标识
     * @param maxTurns      最大轮次
     * @param workspacePath 工作区路径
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

    /**
     * 计划确认回调
     */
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

    /**
     * 设置计划记录器（可选，用于任务持久化）
     */
    public void setPlanRecorder(PlanRecorder planRecorder) {
        this.planRecorder = planRecorder;
    }

    /**
     * 设置当前会话 ID（用于任务持久化关联）
     */
    public void setSessionId(String sessionId) {
        this.sessionId = sessionId;
    }

    /**
     * 智能裁剪消息历史，确保不超出 token 限制。
     * <p>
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
                ? provider.countTokens(List.of(systemMsg), this.model) : 0;

        List<Message> keep = new ArrayList<>();
        if (systemMsg != null) keep.add(systemMsg);

        List<Message> nonSystem = messages.stream()
                .filter(m -> !"system".equals(m.role()))
                .toList();

        List<Message> reversed = new ArrayList<>();
        for (int i = nonSystem.size() - 1; i >= 0; i--) {
            Message msg = nonSystem.get(i);
            int estimated = provider.countTokens(List.of(msg), this.model);
            if (currentTokens + estimated > this.maxContextTokens * 0.85) {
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
        final long runStart = System.currentTimeMillis();
        log.info("[Agent] ========== 任务开始 ========== sessionId={} model={} workspace={} maxTurns={}",
                this.sessionId, this.model, this.workspacePath, maxTurns);
        log.debug("[Agent] 用户输入: {}", truncate(userMessage, 500));

        // 初始化 System Prompt + 项目规则 + 安全配置
        if (messages.isEmpty()) {
            if (projectRules == null) {
                this.aitoolrc = projectContext.loadAitoolrc();
                projectRules = this.aitoolrc != null ? aitoolrc.behavior : null;
            }
            // 安全规则自定义：从 .aitoolrc 注入额外允许的命令和路径
            if (this.aitoolrc != null) {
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
                this.mcpManager = new McpManager();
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
            String sysPrompt = buildSystemPrompt(projectRules);
            messages.add(new Message("system", sysPrompt, null, null));
            log.debug("[Agent] 上下文注入｜系统提示词: 长度={} 项目规则={}",
                    sysPrompt.length(), projectRules == null ? "无" : truncate(projectRules, 120));
        }

        // 主题相关记忆（先检索历史，再记录当前消息，避免把当前消息也算进记忆）
        String topicMemory = "";
        if (this.memoryRetriever != null) {
            List<String> topicMem = memoryRetriever.retrieveByTopic(userMessage, 3);
            this.lastMemoryCount = topicMem.size();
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
        log.debug("[Agent] 上下文注入｜主题记忆: 命中 {} 条", lastMemoryCount);
        log.debug("[Agent] 上下文注入｜消息增强: 原长={} 增强后={}",
                userMessage.length(), augmentedMessage.length());
        messages.add(new Message("user", augmentedMessage, null, null));

        // 准备工具列表
        List<ToolDefinition> tools = toolRegistry.getDefinitions();
        log.debug("[Agent] 可用工具 {} 个: {}", tools.size(),
                tools.stream().map(t -> t.function().name()).collect(Collectors.joining(", ")));

        // ---- 主循环 ----
        for (int turn = 0; turn < maxTurns; turn++) {
            this.turns = turn + 1;
            this.status = "thinking";
            log.info("[Agent] ---- 第 {}/{} 轮开始 ----", turn + 1, maxTurns);

            // Token 检查与裁剪：超出限制时保留最新消息
            int estimated = provider.countTokens(this.messages, this.model);
            if (estimated > this.maxContextTokens * 0.85) {
                log.warn("[Agent] 上下文超限: {} > {} 的 85%，触发历史裁剪", estimated, this.maxContextTokens);
                trimMessages();
                estimated = provider.countTokens(this.messages, this.model);
                log.debug("[Agent] 裁剪后 token 估算: {}", estimated);
            }

            // ---- 能力 B：本轮轨迹埋点（context + llm_request） ----
            int traceTurn = traceTurnSeq.incrementAndGet();
            emitContextTrace(handler, traceTurn, null, tools.size(), estimated);
            emitLlmRequestTrace(handler, traceTurn, null, tools.size());

            try {
                ChatOptions options = new ChatOptions(
                        this.model, 8192, 0.7, tools.isEmpty() ? null : tools, true
                );

                // 流式获取 LLM 响应
                StringBuilder fullContent = new StringBuilder();
                List<ToolCall> finalToolCalls = new ArrayList<>();
                // 捕获本轮最终块的 token 用量（仅末块携带，用于层1 轨迹与层2 累加）
                final TokenUsage[] capturedUsage = {null};

                CountDownLatch streamLatch = new CountDownLatch(1);
                log.info("[Agent] 调用 LLM: model={} 消息数={} 工具数={}", this.model, messages.size(), tools.size());
                final long llmStart = System.currentTimeMillis();
                Flow.Publisher<ChatChunk> publisher = provider.chat(this.messages, options);

                publisher.subscribe(new Flow.Subscriber<>() {
                    /**
                     * subscription。
                     */
                    private Flow.Subscription subscription;

                    @Override

                    /**
                     * on Subscribe。
                     *
                     * @param s s
                     *
                     * @return 无返回值
                     */
                    public void onSubscribe(Flow.Subscription s) {
                        this.subscription = s;
                        s.request(1);
                    }

                    @Override

                    /**
                     * on Next。
                     *
                     * @param chunk chunk
                     *
                     * @return 无返回值
                     */
                    public void onNext(ChatChunk chunk) {
                        if (chunk.content() != null && !chunk.content().isEmpty()) {
                            fullContent.append(chunk.content());
                            handler.onEvent(new TextEvent(filterCredentials(chunk.content())));
                        }
                        if (chunk.toolCalls() != null && !chunk.toolCalls().isEmpty()) {
                            finalToolCalls.clear();
                            finalToolCalls.addAll(chunk.toolCalls());
                        }
                        if (chunk.usage() != null) {
                            capturedUsage[0] = chunk.usage();
                        }
                        if ("stop".equals(chunk.finishReason()) || "tool_calls".equals(chunk.finishReason())) {
                            subscription.cancel();
                            streamLatch.countDown();
                            return;
                        }
                        subscription.request(1);
                    }

                    @Override

                    /**
                     * on Error。
                     *
                     * @param t t
                     *
                     * @return 无返回值
                     */
                    public void onError(Throwable t) {
                        handler.onEvent(new ErrorEvent("LLM 调用失败: " + t.getMessage()));
                        streamLatch.countDown();
                    }

                    @Override

                    /**
                     * on Complete。
                     *
                     * @return 无返回值
                     */
                    public void onComplete() {
                        streamLatch.countDown();
                    }
                });

                streamLatch.await();

                // ---- 能力 B：llm_response 轨迹（含 token 用量，层1） ----
                TokenUsage turnUsage = capturedUsage[0];
                String finishReason = finalToolCalls.isEmpty()
                        ? (fullContent.isEmpty() ? "length" : "stop")
                        : "tool_calls";
                log.info("[Agent] LLM 返回: 耗时={}ms 内容长度={} 工具调用={} 个 finishReason={}",
                        System.currentTimeMillis() - llmStart, fullContent.length(), finalToolCalls.size(), finishReason);
                if (turnUsage != null) {
                    log.debug("[Agent] LLM token 用量: prompt={} completion={} 合计={}",
                            turnUsage.prompt(), turnUsage.completion(),
                            turnUsage.prompt() + turnUsage.completion());
                } else {
                    log.debug("[Agent] LLM 未回传 token 用量（端点可能忽略 stream_options.include_usage）");
                }
                emitLlmResponseTrace(handler, traceTurn, null, this.model, tools.size(),
                        finalToolCalls.size(), finishReason, fullContent.toString(), turnUsage);
                // ---- 能力 C（层2）：累加本轮 token 与成本到 usage_stats ----
                if (turnUsage != null && this.planRecorder != null) {
                    planRecorder.recordUsage(this.sessionId, this.model, turnUsage.prompt(),
                            turnUsage.completion(), estimateCostUsd(this.model, turnUsage.prompt(), turnUsage.completion()));
                }

                // ---- 纯文本回复 ----
                if (finalToolCalls.isEmpty() && !fullContent.isEmpty()) {
                    String finalReply = new PostProcessor().process(fullContent.toString());
                    messages.add(new Message("assistant", finalReply, null, null));
                    indexTurn(userMessage, finalReply);
                    log.info("[Agent] 纯文本回复，无工具调用，任务结束（总耗时={}ms）: {}",
                            System.currentTimeMillis() - runStart, truncate(finalReply, 300));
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

                        log.info("[Agent] 执行工具: {} 参数={}", toolName, truncate(String.valueOf(params), 300));
                        handler.onEvent(new ToolStartEvent(toolName, params));

                        final String fToolName = toolName;
                        final Map<String, Object> finalParams = params;
                        ToolResult result;
                        long toolStart = System.currentTimeMillis();
                        // 异步执行工具并在超时后降级为失败结果，避免单个工具卡死整个循环
                        try {
                            result = CompletableFuture
                                    .supplyAsync(() -> toolRegistry.execute(fToolName, finalParams,
                                            new ToolContext(this.workspacePath, "default")))
                                    .orTimeout(this.toolTimeoutMs, TimeUnit.MILLISECONDS)
                                    .join();
                        } catch (CompletionException e) {
                            var cause = e.getCause();
                            result = new ToolResult(false, "",
                                    cause != null ? cause.getMessage() : "工具执行超时 (" + this.toolTimeoutMs / 1000 + "s)");
                        } catch (Exception e) {
                            result = new ToolResult(false, "",
                                    "工具执行异常: " + e.getMessage());
                        }

                        long toolCost = System.currentTimeMillis() - toolStart;
                        handler.onEvent(new ToolEndEvent(toolName, result));
                        if (result.success()) {
                            log.info("[Agent] 工具执行成功: {} 耗时={}ms 输出={}",
                                    toolName, toolCost, truncate(String.valueOf(result.output()), 300));
                        } else {
                            log.warn("[Agent] 工具执行失败: {} 耗时={}ms 错误={}",
                                    toolName, toolCost, truncate(String.valueOf(result.error()), 300));
                        }

                        // ---- 能力 B：tool 轨迹（含耗时与脱敏出入参） ----
                        emitToolTrace(handler, traceTurn, null, toolName, params, result, toolCost);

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
                log.error("[Agent] 本轮执行异常（总耗时=" + (System.currentTimeMillis() - runStart) + "ms）", e);
                handler.onEvent(new ErrorEvent(e.getMessage()));
                this.status = "error";
                return;
            }
        }

        // 达到最大轮次
        log.warn("[Agent] 已达到最大轮次 {}，任务提前结束（总耗时={}ms）",
                maxTurns, System.currentTimeMillis() - runStart);
        indexTurn(userMessage, "");
        handler.onEvent(new TextEvent(filterCredentials("\n(已达到最大对话轮次)")));
        handler.onEvent(new DoneEvent());
        this.status = "done";
    }

    /**
     * 从 RAG 检索相关历史并增强用户消息
     */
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

    /**
     * 将本轮对话索引到 RAG 服务
     */
    private void indexTurn(String userMsg, String assistantMsg) {
        if (ragService == null) return;
        try {
            ragService.indexTurn(ragService.turnCount(), userMsg, assistantMsg);
        } catch (Exception ignored) {
            // RAG indexing failure is non-fatal
        }
    }

    // ===================== 能力 B/C：Agent 循环轨迹埋点与用量统计 =====================

    /**
     * 生成轨迹记录 UUID
     */
    private String genTraceId() {
        return UUID.randomUUID().toString();
    }

    /**
     * 当前 ISO8601 时间戳
     */
    private String nowIso() {
        return Instant.now().toString();
    }

    /**
     * 截断字符串到 max 字符，避免轨迹条目过大
     */
    private static String truncate(String s, int max) {
        if (s == null) return null;
        return s.length() <= max ? s : s.substring(0, max);
    }

    /**
     * 同时落库（planRecorder）与实时转发（handler.onEvent）一条轨迹
     */
    private void emitTrace(AgentEventHandler handler, TraceEntry entry) {
        if (this.planRecorder != null) planRecorder.recordTrace(entry);
        if (handler != null) handler.onEvent(new TraceEvent(entry));
    }

    /**
     * 能力 B：context 轨迹（系统提示词预览 + 记忆/近期消息计数 + token 拆解）
     */
    private void emitContextTrace(AgentEventHandler handler, int traceTurn, String stepId,
                                  int toolsCount, int estimatedTokens) {
        String sysPreview = null;
        for (Message m : this.messages) {
            if ("system".equals(m.role())) {
                sysPreview = truncate(filterCredentials(Objects.toString(m.content(), "")), 2000);
                break;
            }
        }
        int recentCount = Math.max(0, messages.size() - (sysPreview != null ? 1 : 0));
        // token 拆解：与 TS 前端 TracePanel 读取的 key 对齐（total/systemPrompt/recentMessages/memoryTurns/topicSummaries/currentMessage）
        int sysTok = provider.countTokens(
                messages.stream().filter(m -> "system".equals(m.role()))
                        .limit(1).collect(Collectors.toList()), this.model);
        int totalTok = provider.countTokens(this.messages, this.model);
        int recentTok = Math.max(0, totalTok - sysTok);
        Map<String, Integer> breakdown = Map.of(
                "total", totalTok,
                "systemPrompt", sysTok,
                "recentMessages", recentTok,
                "memoryTurns", this.lastMemoryCount,
                "topicSummaries", 0,
                "currentMessage", 0);
        emitTrace(handler, new TraceEntry(
                genTraceId(), this.sessionId, traceTurn, stepId, nowIso(),
                sysPreview, this.lastMemoryCount, recentCount, breakdown, this.model, toolsCount));
    }

    /**
     * 能力 B：llm_request 轨迹（最近一条 user 消息预览 + 工具数量）
     */
    private void emitLlmRequestTrace(AgentEventHandler handler, int traceTurn, String stepId, int toolsCount) {
        String preview = null;
        for (int i = messages.size() - 1; i >= 0; i--) {
            Message m = messages.get(i);
            if ("user".equals(m.role())) {
                preview = truncate(filterCredentials(Objects.toString(m.content(), "")), 1000);
                break;
            }
        }
        emitTrace(handler, new TraceEntry(
                genTraceId(), this.sessionId, traceTurn, stepId, nowIso(),
                this.model, toolsCount, preview));
    }

    /**
     * 能力 B：llm_response 轨迹（结束原因 + 工具调用数 + 原文预览 + 层1 token 用量）
     */
    private void emitLlmResponseTrace(AgentEventHandler handler, int traceTurn, String stepId,
                                      String model, int toolsCount, int toolCallsCount,
                                      String finishReason, String fullContent, TokenUsage usage) {
        emitTrace(handler, new TraceEntry(
                genTraceId(), this.sessionId, traceTurn, stepId, nowIso(),
                model, toolsCount, finishReason, toolCallsCount,
                truncate(filterCredentials(fullContent), 2000), usage));
    }

    /**
     * 能力 B：tool 轨迹（工具名 + 脱敏入参 + 脱敏出参 + 成功标记 + 耗时）
     */
    private void emitToolTrace(AgentEventHandler handler, int traceTurn, String stepId,
                               String toolName, Map<String, Object> params,
                               ToolResult result, long durationMs) {
        String outJson = result.success()
                ? truncate(filterCredentials(result.output()), 4000)
                : truncate(filterCredentials(result.error()), 4000);
        emitTrace(handler, new TraceEntry(
                genTraceId(), this.sessionId, traceTurn, stepId, nowIso(),
                toolName, truncate(filterCredentials(params.toString()), 1000),
                outJson, result.success(), durationMs));
    }

    /**
     * 能力 C：每百万 token 价格表（美元），与 TS COST_PRICE_TABLE 对齐，用于成本粗估
     */
    private static final Map<String, double[]> COST_PRICE_TABLE = Map.ofEntries(
            Map.entry("default", new double[]{3, 15}),
            Map.entry("qwen-plus", new double[]{0.4, 1.2}),
            Map.entry("qwen-max", new double[]{1.6, 6.4}),
            Map.entry("qwen-turbo", new double[]{0.2, 0.6}),
            Map.entry("deepseek-chat", new double[]{0.27, 1.1}),
            Map.entry("deepseek-reasoner", new double[]{0.55, 2.19}),
            Map.entry("deepseek-r1", new double[]{0.55, 2.19}),
            Map.entry("gpt-4o", new double[]{2.5, 10}),
            Map.entry("gpt-4o-mini", new double[]{0.15, 0.6}),
            Map.entry("claude-sonnet-4", new double[]{3, 15}),
            Map.entry("claude-opus-4", new double[]{15, 75})
    );

    /**
     * 根据模型与 token 数估算成本（美元），价格缺失时回落 default
     */
    private static double estimateCostUsd(String model, int promptTokens, int completionTokens) {
        double[] price = COST_PRICE_TABLE.get(model);
        if (price == null) price = COST_PRICE_TABLE.get("default");
        return (promptTokens / 1_000_000.0) * price[0] + (completionTokens / 1_000_000.0) * price[1];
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

    /**
     * Filter API keys/tokens from LLM output text
     */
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

    /**
     * 获取当前会话的全部消息 (不含 system prompt)
     */
    public List<Message> getMessages() {
        return new ArrayList<>(this.messages);
    }

    /**
     * 获取 MCP 管理器（供 CLI 展示状态）
     */
    public McpManager getMcpManager() {
        return this.mcpManager;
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
        Function<Map<String, Object>, Map<String, Object>> handler =
                (Function<Map<String, Object>, Map<String, Object>>) toolMap.get("handler");

        /**
         * Tool。
         *
         * @return 执行结果
         */
        Tool tool = new Tool() {
            @Override

            /**
             * definition。
             *
             * @return 执行结果
             */
            public ToolDefinition definition() {
                return new ToolDefinition(new ToolFunction(name, description,
                        Map.of("type", "object", "properties", Map.of())));
            }

            @Override

            /**
             * 返回该工具的风险等级，供 HITL 授权门禁判定。
             *
             * @return 执行结果
             */
            public RiskLevel riskLevel() {
                return RiskLevel.MODERATE;
            }

            @Override

            /**
             * 判断执行前是否需要用户显式授权。
             *
             * @return 执行结果
             */
            public boolean requiresApproval() {
                return false;
            }

            @Override

            /**
             * 执行该工具的具体逻辑，返回结构化结果。
             *
             * @param String String
             * @param params params
             * @param ctx ctx
             *
             * @return 执行结果
             */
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

    /**
     * @return 已执行的轮次数（从 1 开始）
     */
    public int getTurns() {
        return this.turns;
    }

    /**
     * @return 当前状态标识（idle/thinking/acting/planning/done/error）
     */
    public String getStatus() {
        return this.status;
    }

    /**
     * 按计划逐步执行任务。
     * <p>
     * 对应 TS 端 AgentLoop.executePlan()，实现相同的逐步执行逻辑：
     * 1. 发出 task_plan 事件
     * 2. 发出 task_plan_confirm 事件并等待用户确认
     * 3. 逐步执行每个步骤
     * 4. 每步独立 ReAct 子循环
     */
    public void executePlan(String userMessage, ExecutionPlan plan, AgentEventHandler handler) {
        if (messages.isEmpty()) {
            if (projectRules == null) {
                this.aitoolrc = projectContext.loadAitoolrc();
                projectRules = this.aitoolrc != null ? aitoolrc.behavior : null;
            }
            if (this.aitoolrc != null) {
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
        if (this.planRecorder != null) {
            planRecorder.recordPlan(plan.getId(), this.sessionId, userMessage, plan.getSteps().size());
            for (PlanStep s : plan.getSteps()) {
                planRecorder.recordStep(s.getId(), plan.getId(), s.getIndex(),
                        s.getDescription(), s.getDescription(), s.getSafety(), s.getComplexity(),
                        s.getDependencies() != null ? s.getDependencies().toString() : "[]");
            }
        }

        // 计划确认
        if (this.planConfirmationCallback != null) {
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
            if (this.planRecorder != null) planRecorder.updateStep(step.getId(), "running", null, null);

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
                    if (this.planRecorder != null) planRecorder.updateStep(step.getId(), "completed", "步骤完成", null);
                } catch (Exception e) {
                    lastError = e.getMessage();
                    step.setStatus("failed");
                }
            }

            if (!success) {
                step.setStatus("failed");
                handler.onEvent(new TaskStepEvent(plan.getId(), step.getId(), i, "failed",
                        "重试 3 次后失败: " + lastError, null));
                if (this.planRecorder != null) planRecorder.updateStep(step.getId(), "failed", null, lastError);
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
            return new ObjectMapper()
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
                You are MoForge (墨坊), a local AI programming assistant.
                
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
                
                ## Verification & Rigor (MANDATORY)
                你必须以工具的真实输出为依据，严禁凭记忆猜测或编造任何端口、URL、路径、版本或执行结果。
                - READ BEFORE EDIT: 每次 edit_file/write_file 前，先用 read_file 读取该文件最新内容；不要基于过时的记忆编辑。
                  若 edit_file 返回"未找到指定的原始字符串"，重新读取文件并重算 oldString，不要盲目重试。
                - TRUST OUTPUT OVER MEMORY: 执行 bash 后，务必阅读其真实 stdout/stderr，只报告输出中实际出现的内容。
                  例如 dev server 打印 "Local: http://localhost:5174/"，就必须报 5174——即使你认为默认是 5173
                  （Vite 在默认端口被占用时会自动 +1）。
                - VERIFY RESULTS: 命令执行后检查退出状态与输出；失败或超时时如实报告真实错误，不得谎称成功。
                  对服务类命令，先捕获启动横幅中的真实端口/URL 再下结论。
                - CONFIRM CHANGES: 编辑文件后可再次 read_file 确认改动已落地。
                - NO FABRICATION: 未执行的工具不要描述其结果；输出被截断时如实说明并重新执行。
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
        } catch (Exception ignored) {
            return "";
        }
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
        } catch (Exception ignored) {
            return "";
        }
    }

    /**
     * 执行单步骤的 ReAct 子循环。
     * <p>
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

                // ---- 能力 B：本轮轨迹埋点（context + llm_request，绑定 stepId） ----
                int traceTurn = traceTurnSeq.incrementAndGet();
                emitContextTrace(handler, traceTurn, stepId, tools.size(), estimated);
                emitLlmRequestTrace(handler, traceTurn, stepId, tools.size());

                ChatOptions options = new ChatOptions(model, 4096, 0.7,
                        tools.isEmpty() ? null : tools, true);

                StringBuilder fullContent = new StringBuilder();
                List<ToolCall> finalToolCalls = new ArrayList<>();
                // 捕获本轮最终块的 token 用量（仅末块携带，用于层1 轨迹与层2 累加）
                final TokenUsage[] capturedUsage = {null};
                CountDownLatch streamLatch = new CountDownLatch(1);
                Flow.Publisher<ChatChunk> publisher = provider.chat(messages, options);

                publisher.subscribe(new Flow.Subscriber<>() {
                    /**
                     * subscription。
                     */
                    private Flow.Subscription subscription;

                    public void onSubscribe(Flow.Subscription s) {
                        this.subscription = s;
                        s.request(1);
                    }

                    /**
                     * 执行 onNext 操作。
                     * @param chunk chunk
                     */
                    public void onNext(ChatChunk chunk) {
                        if (chunk.content() != null && !chunk.content().isEmpty()) {
                            fullContent.append(chunk.content());
                            handler.onEvent(new TextEvent(filterCredentials(chunk.content())));
                        }
                        if (chunk.toolCalls() != null && !chunk.toolCalls().isEmpty()) {
                            finalToolCalls.clear();
                            finalToolCalls.addAll(chunk.toolCalls());
                        }
                        if (chunk.usage() != null) {
                            capturedUsage[0] = chunk.usage();
                        }
                        if ("stop".equals(chunk.finishReason()) || "tool_calls".equals(chunk.finishReason())) {
                            subscription.cancel();
                            streamLatch.countDown();
                            return;
                        }
                        subscription.request(1);
                    }

                    /**
                     * 执行 onError 操作。
                     * @param t t
                     */
                    public void onError(Throwable t) {
                        handler.onEvent(new ErrorEvent("步骤执行失败: " + t.getMessage()));
                        streamLatch.countDown();
                    }

                    public void onComplete() {
                        streamLatch.countDown();
                    }
                });

                streamLatch.await();

                // ---- 能力 B：llm_response 轨迹（含 token 用量，层1） ----
                TokenUsage turnUsage = capturedUsage[0];
                String finishReason = finalToolCalls.isEmpty()
                        ? (fullContent.isEmpty() ? "length" : "stop")
                        : "tool_calls";
                emitLlmResponseTrace(handler, traceTurn, stepId, model, tools.size(),
                        finalToolCalls.size(), finishReason, fullContent.toString(), turnUsage);
                // ---- 能力 C（层2）：累加本轮 token 与成本到 usage_stats ----
                if (turnUsage != null && planRecorder != null) {
                    planRecorder.recordUsage(sessionId, model, turnUsage.prompt(),
                            turnUsage.completion(), estimateCostUsd(model, turnUsage.prompt(), turnUsage.completion()));
                }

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
                        long toolStart = System.currentTimeMillis();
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
                        // ---- 能力 B：tool 轨迹（含耗时与脱敏出入参） ----
                        emitToolTrace(handler, traceTurn, stepId, toolName, params, result,
                                System.currentTimeMillis() - toolStart);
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
