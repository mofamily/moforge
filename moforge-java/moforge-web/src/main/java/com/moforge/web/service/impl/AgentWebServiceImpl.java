package com.moforge.web.service.impl;

import com.moforge.core.agent.*;
import com.moforge.core.config.ConfigPersistence;
import com.moforge.core.llm.LLMProvider;
import com.moforge.core.llm.OpenAICompatibleEmbeddingProvider;
import com.moforge.core.llm.OpenAICompatibleProvider;
import com.moforge.core.planning.ExecutionPlan;
import com.moforge.core.planning.IntentAnalyzer;
import com.moforge.core.planning.TaskPlanner;
import com.moforge.core.rag.RagService;
import com.moforge.core.session.SessionManager;
import com.moforge.core.session.SessionManagerPlanRecorder;
import com.moforge.core.tools.*;
import com.moforge.web.dto.ChatRequest;
import com.moforge.web.service.AgentWebService;
import com.moforge.web.ws.AgentWebSocketHandler;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;

import java.util.Map;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * Agent 业务服务：Web 层与 core 智能体核心之间的桥接。
 *
 * <p>职责：构造 LLM 供应商与工具集、按需接入 RAG 记忆与任务持久化、
 * 在独立线程池中异步运行 {@code AgentLoop}，并把核心产生的事件经
 * {@link AgentWebSocketHandler} 转发给前端。维护各会话的“是否在运行”标志以做并发互斥。</p>
 *
 * @author jizhen
 * @CreateDate: 2026/9/17 03:55
 * @Version: 1.0
 */
@Service
public class AgentWebServiceImpl implements AgentWebService {
    /**
     * 日志记录器。
     */

    private static final Logger log = LoggerFactory.getLogger(AgentWebService.class);

    /**
     * WebSocket 事件桥，用于把 Agent 事件推送到前端。
     */
    private final AgentWebSocketHandler wsHandler;
    /**
     * 异步线程池：每个 Agent 运行在独立任务中，避免阻塞 Web 请求线程。
     */
    private final ExecutorService executor = Executors.newCachedThreadPool();
    /**
     * 会话运行标志表：sessionId → 是否正在运行，用于防止同一会话并发执行。
     */
    private final Map<String, AtomicBoolean> activeAgents = new ConcurrentHashMap<>();
    /**
     * 配置持久化组件（当前构造时新建实例）。
     */
    private final ConfigPersistence config;
    /**
     * 全局工具注册表，注册了文件/命令/搜索/Git/Web/任务等全部可用工具。
     */
    private final ToolRegistry toolRegistry;

    /**
     * 构造器注入 WS 处理器，并初始化配置、工具注册表。
     *
     * @param wsHandler WebSocket 事件桥
     */
    public AgentWebServiceImpl(AgentWebSocketHandler wsHandler) {
        this.wsHandler = wsHandler;
        this.config = new ConfigPersistence();

        this.toolRegistry = new ToolRegistry();
        this.toolRegistry.registerAll(FileTools.createAll());
        this.toolRegistry.register(BashTool.create());
        this.toolRegistry.registerAll(SearchTools.createAll());
        this.toolRegistry.registerAll(GitTools.createAll());
        this.toolRegistry.registerAll(WebTools.createAll());
        this.toolRegistry.registerAll(ProjectTools.createAll());
        this.toolRegistry.registerAll(GitExtendedTools.createAll());
        this.toolRegistry.registerAll(TaskTools.createAll());
        this.toolRegistry.registerAll(UtilityTools.createAll());
    }

    /**
     * 依据前端配置构造 OpenAI 兼容的 LLM 供应商，缺失字段回退默认值。
     *
     * <p>任何构造异常均降级为使用内置 deepseek 默认配置，保证流程不中断。</p>
     *
     * @param agentConfig 前端传入的模型配置（可为 null）
     * @return LLM 供应商实例
     */
    @SuppressWarnings("unchecked")
    private LLMProvider createProvider(ChatRequest.AgentConfig agentConfig) {
        try {
            String providerId = agentConfig.getProviderId() != null
                    ? agentConfig.getProviderId() : "deepseek";
            String baseURL = agentConfig.getBaseURL() != null
                    ? agentConfig.getBaseURL() : "";
            String apiKey = agentConfig.getApiKey() != null
                    ? agentConfig.getApiKey() : "";
            String model = agentConfig.getModel() != null
                    ? agentConfig.getModel() : "deepseek-chat";

            return OpenAICompatibleProvider.create(providerId, apiKey, model, baseURL);
        } catch (Exception e) {
            log.warn("Failed to create provider from config, using default", e);
            return new OpenAICompatibleProvider("", "https://api.deepseek.com/v1", "deepseek-chat");
        }
    }

    /**
     * 启动指定会话的 Agent：异步执行意图分析→任务规划→循环运行。
     *
     * <p>若该会话已有 Agent 在运行则发送 error 并直接返回（并发互斥）。
     * 成功后：尝试意图分析与任务规划，有 plan 则按计划执行，否则走常规 AgentLoop。</p>
     *
     * @param sessionId   目标会话 ID
     * @param message     用户消息
     * @param agentConfig 模型运行配置（可为 null）
     */
    public void runAgent(String sessionId, String message, ChatRequest.AgentConfig agentConfig) {
        AtomicBoolean running = activeAgents.computeIfAbsent(sessionId,
                k -> new AtomicBoolean(false));

        // 并发互斥：同一会话不允许同时运行多个 Agent
        if (running.get()) {
            wsHandler.sendEvent(sessionId, "error", "Agent is already running for this session");
            return;
        }

        running.set(true);

        CompletableFuture.runAsync(() -> {
            try {
                LLMProvider provider = createProvider(agentConfig);
                String model = agentConfig != null && agentConfig.getModel() != null
                        ? agentConfig.getModel() : "deepseek-chat";
                int maxTurns = agentConfig != null ? agentConfig.getMaxTurns() : 30;
                if (maxTurns <= 0) maxTurns = 30;
                int toolTimeout = agentConfig != null ? agentConfig.getToolTimeout() : 120;
                if (toolTimeout <= 0) toolTimeout = 120;

                // G5: 构造真实 Embedding Provider 与 RAG 服务（Ollama 等无 embedding 时跳过）
                OpenAICompatibleEmbeddingProvider embedder = OpenAICompatibleEmbeddingProvider.create(
                        agentConfig != null && agentConfig.getProviderId() != null
                                ? agentConfig.getProviderId() : "deepseek",
                        agentConfig != null && agentConfig.getApiKey() != null
                                ? agentConfig.getApiKey() : "",
                        model,
                        agentConfig != null && agentConfig.getBaseURL() != null
                                ? agentConfig.getBaseURL() : "");
                RagService ragService = embedder != null ? new RagService(embedder) : null;

                AgentLoopImpl agentLoop = new AgentLoopImpl(
                        provider, this.toolRegistry, model, maxTurns,
                        System.getProperty("user.dir"));
                agentLoop.setConfirmationCallback((toolName, confirmMsg) -> true);
                // G5/G7: 接入 RAG 记忆与任务持久化
                if (ragService != null) agentLoop.setRagService(ragService);
                SessionManager sessionManager = new SessionManager();
                agentLoop.setPlanRecorder(new SessionManagerPlanRecorder(sessionManager));
                agentLoop.setSessionId(sessionId);

                AgentEventHandler handler = createEventHandler(sessionId);

                // 尝试意图分析 + 任务规划
                IntentAnalyzer analyzer = new IntentAnalyzer(provider);
                TaskPlanner planner = new TaskPlanner(provider);
                ExecutionPlan plan = null;
                try {
                    var intent = analyzer.analyze(message);
                    var rawPlan = planner.plan(intent);
                    if (rawPlan != null && rawPlan.getSteps() != null && !rawPlan.getSteps().isEmpty()) {
                        plan = rawPlan;
                    }
                } catch (Exception e) {
                    log.debug("Task planning skipped: {}", e.getMessage());
                }

                if (plan != null) {
                    agentLoop.executePlan(message, plan, handler);
                } else {
                    agentLoop.run(message, handler);
                }
            } catch (Exception e) {
                log.error("[Agent] Error for session: {}", sessionId, e);
                wsHandler.sendEvent(sessionId, "error", e.getMessage());
            } finally {
                activeAgents.remove(sessionId);
            }
        }, this.executor);
    }

    /**
     * 构造事件处理器：将 core 的 {@code AgentEvent} 映射为 WebSocket 事件类型并转发。
     *
     * <p>覆盖文本、工具起止、错误、完成以及任务计划/步骤/暂停/完成等事件，
     * 另有确认请求与上下文信息事件的适配。</p>
     *
     * @param sessionId 目标会话 ID
     * @return 事件回调
     */
    private AgentEventHandler createEventHandler(String sessionId) {
        return event -> {
            if (event instanceof TextEvent) {
                wsHandler.sendEvent(sessionId, "text", ((TextEvent) event).content(), null);
            } else if (event instanceof ToolStartEvent e) {
                wsHandler.sendEvent(sessionId, "tool_start", null, e.toolName());
            } else if (event instanceof ToolEndEvent e) {
                wsHandler.sendEvent(sessionId, "tool_end", null, e.toolName());
            } else if (event instanceof ErrorEvent e) {
                wsHandler.sendEvent(sessionId, "error", e.message(), null);
            } else if (event instanceof DoneEvent) {
                wsHandler.sendEvent(sessionId, "done", null, null);
            }
            // Task plan events
            else if (event instanceof TaskPlanEvent e) {
                wsHandler.sendTaskPlanEvent(sessionId, e.planId(), e.steps());
            } else if (event instanceof TaskPlanConfirmEvent e) {
                wsHandler.sendTaskPlanConfirmEvent(sessionId, e.planId(), e.stepsCount());
            } else if (event instanceof TaskStepEvent e) {
                wsHandler.sendTaskStepEvent(sessionId, e.planId(), e.stepId(),
                        e.stepIndex(), e.status(), e.detail(), e.result());
            } else if (event instanceof TaskPauseEvent e) {
                wsHandler.sendTaskPauseEvent(sessionId, e.planId(), e.stepId(),
                        e.reason(), e.message());
            } else if (event instanceof TaskDoneEvent e) {
                wsHandler.sendTaskDoneEvent(sessionId, e.planId(), e.status());
            }
            // Additional events
            else if (event instanceof ToolApprovalRequestEvent e) {
                wsHandler.sendEvent(sessionId, "confirm_required", e.message(), null);
            } else if (event instanceof ContextInfoEvent e) {
                wsHandler.sendEvent(sessionId, "context_info",
                        String.format("topics=%s turns=%d", e.topicsReferenced(), e.turnsRetrieved().size()), null);
            }
            // 能力 B：轨迹事件实时转发（落库已在 PlanRecorder 桥接中完成）
            else if (event instanceof TraceEvent e) {
                wsHandler.sendTraceEvent(sessionId, e.entry());
            }
        };
    }

    /**
     * 取消指定会话的 Agent：移除运行标志并置为 false，推送 done 事件。
     *
     * @param sessionId 目标会话 ID
     */
    public void cancelAgent(String sessionId) {
        AtomicBoolean running = activeAgents.remove(sessionId);
        if (running != null) {
            running.set(false);
            wsHandler.sendEvent(sessionId, "done", null);
        }
    }
}
