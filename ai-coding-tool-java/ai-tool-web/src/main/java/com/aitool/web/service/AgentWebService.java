package com.aitool.web.service;

import com.aitool.core.agent.*;
import com.aitool.core.llm.LLMProvider;
import com.aitool.core.llm.OpenAICompatibleEmbeddingProvider;
import com.aitool.core.llm.OpenAICompatibleProvider;
import com.aitool.core.rag.RagService;
import com.aitool.core.session.SessionManager;
import com.aitool.core.session.SessionManagerPlanRecorder;
import com.aitool.core.planning.ExecutionPlan;
import com.aitool.core.planning.IntentAnalyzer;
import com.aitool.core.planning.TaskPlanner;
import com.aitool.core.tools.ToolRegistry;
import com.aitool.core.tools.BashTool;
import com.aitool.core.tools.FileTools;
import com.aitool.core.tools.SearchTools;
import com.aitool.core.tools.GitTools;
import com.aitool.core.tools.WebTools;
import com.aitool.core.tools.ProjectTools;
import com.aitool.core.tools.GitExtendedTools;
import com.aitool.core.tools.TaskTools;
import com.aitool.core.tools.UtilityTools;
import com.aitool.core.config.ConfigPersistence;
import com.aitool.web.dto.ChatRequest;
import com.aitool.web.ws.AgentWebSocketHandler;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;

import java.util.Map;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;

@Service
public class AgentWebService {

    private static final Logger log = LoggerFactory.getLogger(AgentWebService.class);

    private final AgentWebSocketHandler wsHandler;
    private final ExecutorService executor = Executors.newCachedThreadPool();
    private final Map<String, AtomicBoolean> activeAgents = new ConcurrentHashMap<>();
    private final ConfigPersistence config;
    private final ToolRegistry toolRegistry;

    public AgentWebService(AgentWebSocketHandler wsHandler) {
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

    public void runAgent(String sessionId, String message, ChatRequest.AgentConfig agentConfig) {
        AtomicBoolean running = activeAgents.computeIfAbsent(sessionId,
                k -> new AtomicBoolean(false));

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
                        provider, toolRegistry, model, maxTurns,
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
        }, executor);
    }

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
        };
    }

    public void cancelAgent(String sessionId) {
        AtomicBoolean running = activeAgents.remove(sessionId);
        if (running != null) {
            running.set(false);
            wsHandler.sendEvent(sessionId, "done", null);
        }
    }
}
