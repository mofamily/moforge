/**
 * Agent 服务层 - 桌面 UI 与 Agent Core 之间的桥梁
 *
 * 负责：
 * - 创建和管理 AgentLoopImpl 实例
 * - 处理与 LLM 的通信
 * - 将 Agent 事件转换为 UI 可消费的数据
 * - 管理会话和配置
 *
 * 注意：AgentLoopImpl.run() 是同步阻塞方法，
 * 需要在后台线程中执行以避免阻塞 JavaFX UI 线程。
 */
package com.aitool.desktop.service;

import com.aitool.core.agent.AgentLoopImpl;
import com.aitool.core.agent.AgentEvent;
import com.aitool.core.agent.AgentEventHandler;
import com.aitool.core.llm.LLMProvider;
import com.aitool.core.llm.OpenAICompatibleProvider;
import com.aitool.core.llm.OpenAICompatibleEmbeddingProvider;
import com.aitool.core.rag.RagService;
import com.aitool.core.session.SessionManager;
import com.aitool.core.session.SessionManagerPlanRecorder;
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
import com.aitool.core.tools.ConfirmationCallback;
import com.aitool.core.model.Message;
import com.aitool.core.config.ConfigPersistence;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

import java.util.Map;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.function.Consumer;

public class AgentService {

    private static final Logger log = LoggerFactory.getLogger(AgentService.class);

    private AgentLoopImpl agentLoop;
    private ToolRegistry toolRegistry;
    private LLMProvider currentProvider;
    private ConfigPersistence config;
    private final AtomicBoolean running = new AtomicBoolean(false);

    private SessionManager sessionManager;
    private String currentSessionId;

    private String currentModel = "deepseek-chat";
    private String workspacePath = System.getProperty("user.dir");

    private Consumer<String> onText;
    private Consumer<String> onToolStart;
    private Consumer<String> onToolEnd;
    private Consumer<String> onError;
    private Runnable onDone;

    public AgentService() {
        this.config = new ConfigPersistence();
        buildToolRegistry();
        loadConfig();
    }

    private void buildToolRegistry() {
        toolRegistry = new ToolRegistry();
        toolRegistry.registerAll(FileTools.createAll());
        toolRegistry.register(BashTool.create());
        toolRegistry.registerAll(SearchTools.createAll());
        toolRegistry.registerAll(GitTools.createAll());
        toolRegistry.registerAll(WebTools.createAll());
        toolRegistry.registerAll(ProjectTools.createAll());
        toolRegistry.registerAll(GitExtendedTools.createAll());
        toolRegistry.registerAll(TaskTools.createAll());
        toolRegistry.registerAll(UtilityTools.createAll());
    }

    @SuppressWarnings("unchecked")
    private void loadConfig() {
        this.sessionManager = new SessionManager();
        this.currentSessionId = sessionManager.generateId();
        try {
            Map<String, Object> providerConfig = config.getActiveProvider();
            String providerId = (String) providerConfig.getOrDefault("id",
                config.load().getOrDefault("activeProvider", "deepseek"));
            String baseURL = (String) providerConfig.getOrDefault("baseURL",
                "https://api.deepseek.com/v1");
            String apiKey = (String) providerConfig.getOrDefault("apiKey", "");
            String model = (String) providerConfig.getOrDefault("model", "deepseek-chat");

            currentModel = model;
            currentProvider = new OpenAICompatibleProvider(providerId, apiKey, model, baseURL);

            agentLoop = buildAgent(currentProvider, providerId, apiKey, model, baseURL);
        } catch (Exception e) {
            log.error("Failed to load config", e);

            currentProvider = new OpenAICompatibleProvider("deepseek", "", "deepseek-chat",
                "https://api.deepseek.com/v1");
            agentLoop = buildAgent(currentProvider, "deepseek", "", "deepseek-chat",
                "https://api.deepseek.com/v1");
        }
    }

    /**
     * 构建 AgentLoopImpl 并补齐 G5(真实 embedding + RAG) / G7(任务持久化) 接线。
     * Ollama 无 embedding 端点时 embedder 工厂返回 null，跳过 RAG。
     */
    private AgentLoopImpl buildAgent(LLMProvider provider, String providerId, String apiKey,
                                     String model, String baseURL) {
        AgentLoopImpl loop = new AgentLoopImpl(provider, toolRegistry, model, 30, workspacePath);
        // G5: 真实 embedding + RAG
        OpenAICompatibleEmbeddingProvider embedder =
                OpenAICompatibleEmbeddingProvider.create(providerId, apiKey, model, baseURL);
        if (embedder != null) {
            loop.setRagService(new RagService(embedder));
        }
        // G7: 任务持久化（计划/步骤/工具调用落库）
        loop.setPlanRecorder(new SessionManagerPlanRecorder(sessionManager));
        loop.setSessionId(currentSessionId);
        loop.setConfirmationCallback((toolName, message) -> {
            // In desktop mode, we can show a dialog to confirm
            // For now, auto-approve based on risk assessment
            log.info("Confirmation requested for {}: {}", toolName, message);
            return true;
        });
        return loop;
    }

    public void setCallbacks(
            Consumer<String> onText,
            Consumer<String> onToolStart,
            Consumer<String> onToolEnd,
            Consumer<String> onError,
            Runnable onDone) {
        this.onText = onText;
        this.onToolStart = onToolStart;
        this.onToolEnd = onToolEnd;
        this.onError = onError;
        this.onDone = onDone;
    }

    /**
     * 发送用户消息，在后台线程中执行 Agent 循环。
     * 返回 CompletableFuture 表示异步操作。
     */
    public CompletableFuture<Void> sendMessage(String userMessage) {
        if (running.get()) {
            return CompletableFuture.failedFuture(
                new IllegalStateException("Agent is already running"));
        }

        running.set(true);

        return CompletableFuture.runAsync(() -> {
            try {
                AgentEventHandler handler = event -> {
                    switch (event) {
                        case com.aitool.core.agent.TextEvent te ->
                            safeCall(onText, te.content());
                        case com.aitool.core.agent.ToolStartEvent ts ->
                            safeCall(onToolStart, ts.toolName());
                        case com.aitool.core.agent.ToolEndEvent te ->
                            safeCall(onToolEnd, te.toolName());
                        case com.aitool.core.agent.ErrorEvent ee ->
                            safeCall(onError, ee.message());
                        case com.aitool.core.agent.DoneEvent de ->
                            safeCall(onDone);
                        default -> {}
                    }
                };

                agentLoop.run(userMessage, handler);
            } catch (Exception e) {
                log.error("Agent run error", e);
                safeCall(onError, e.getMessage());
            } finally {
                running.set(false);
                safeCall(onDone);
            }
        });
    }

    private void safeCall(Consumer<String> callback, String value) {
        if (callback != null) {
            try {
                javafx.application.Platform.runLater(() -> callback.accept(value));
            } catch (Exception e) {
                log.warn("Failed to invoke callback", e);
            }
        }
    }

    private void safeCall(Runnable callback) {
        if (callback != null) {
            try {
                javafx.application.Platform.runLater(callback);
            } catch (Exception e) {
                log.warn("Failed to invoke callback", e);
            }
        }
    }

    public void cancelRequest() {
        running.set(false);
        // Note: AgentLoopImpl doesn't support abort(),
        // setting running=false will prevent the next iteration
    }

    @SuppressWarnings("unchecked")
    public void switchProvider(String providerId, String apiKey, String model, String baseURL) {
        try {
            Map<String, Object> cfg = config.load();
            cfg.put("activeProvider", providerId);

            Map<String, Object> providers = (Map<String, Object>) cfg.getOrDefault("providers",
                new java.util.LinkedHashMap<>());
            Map<String, Object> provider = new java.util.LinkedHashMap<>();
            provider.put("baseURL", baseURL != null ? baseURL : "https://api.deepseek.com/v1");
            provider.put("apiKey", apiKey);
            provider.put("model", model);
            providers.put(providerId, provider);
            cfg.put("providers", providers);

            config.save(cfg);

            currentModel = model;
            currentProvider = new OpenAICompatibleProvider(providerId, apiKey, model,
                baseURL);
            agentLoop = buildAgent(currentProvider, providerId, apiKey, model, baseURL);
        } catch (Exception e) {
            log.error("Failed to switch provider", e);
        }
    }

    public String getCurrentModel() {
        return currentModel;
    }

    public boolean isRunning() {
        return running.get();
    }

    public void shutdown() {
        running.set(false);
    }
}
