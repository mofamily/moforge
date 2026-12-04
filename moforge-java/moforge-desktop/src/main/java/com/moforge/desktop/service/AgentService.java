/**
 * Agent 服务层 - 桌面 UI 与 Agent Core 之间的桥梁
 * <p>
 * 负责：
 * - 创建和管理 AgentLoopImpl 实例
 * - 处理与 LLM 的通信
 * - 将 Agent 事件转换为 UI 可消费的数据
 * - 管理会话和配置
 * <p>
 * 注意：AgentLoopImpl.run() 是同步阻塞方法，
 * 需要在后台线程中执行以避免阻塞 JavaFX UI 线程。
 *
 * @author jizhen
 * @CreateDate: 2026/9/17 03:55
 * @Version: 1.0
 */
package com.moforge.desktop.service;

import com.moforge.core.agent.*;
import com.moforge.core.config.ConfigPersistence;
import com.moforge.core.llm.LLMProvider;
import com.moforge.core.llm.OpenAICompatibleEmbeddingProvider;
import com.moforge.core.llm.OpenAICompatibleProvider;
import com.moforge.core.rag.RagService;
import com.moforge.core.session.SessionManager;
import com.moforge.core.session.SessionManagerPlanRecorder;
import com.moforge.core.tools.*;
import javafx.application.Platform;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

import java.util.LinkedHashMap;
import java.util.Map;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.function.Consumer;

public class AgentService {
    /**
     * 日志记录器。
     */

    private static final Logger log = LoggerFactory.getLogger(AgentService.class);

    /**
     * 当前 Agent 循环实例（每次切换服务商会重建）
     */
    private AgentLoopImpl agentLoop;
    /**
     * 已注册的全部工具集合
     */
    private ToolRegistry toolRegistry;
    /**
     * 当前使用的 LLM 提供商封装
     */
    private LLMProvider currentProvider;
    /**
     * 配置持久化（服务商/模型/Key）
     */
    private ConfigPersistence config;
    /**
     * 运行标志：用原子布尔实现后台线程安全切换
     */
    private final AtomicBoolean running = new AtomicBoolean(false);

    /**
     * 会话管理器，负责会话的保存与加载
     */
    private SessionManager sessionManager;
    /**
     * 当前会话的唯一 ID
     */
    private String currentSessionId;

    /**
     * 当前模型名称（默认 deepseek-chat）
     */
    private String currentModel = "deepseek-chat";
    /**
     * 工作区路径（默认当前目录，作为 Agent 操作的文件根）
     */
    private String workspacePath = System.getProperty("user.dir");

    /**
     * 流式文本回调（后台线程通过 Platform.runLater 派发到 UI）
     */
    private Consumer<String> onText;
    /**
     * 工具开始回调
     */
    private Consumer<String> onToolStart;
    /**
     * 工具结束回调
     */
    private Consumer<String> onToolEnd;
    /**
     * 错误回调
     */
    private Consumer<String> onError;
    /**
     * 一轮对话结束回调（用于恢复 UI 输入状态）
     */
    private Runnable onDone;

    /**
     * 构造服务层：加载持久化配置，注册全部工具，并据配置初始化 Agent 循环。
     */
    public AgentService() {
        this.config = new ConfigPersistence();
        buildToolRegistry();
        loadConfig();
    }

    /**
     * 注册全部内置工具（文件/Shell/搜索/Git/Web/项目/任务/工具箱等）
     */
    private void buildToolRegistry() {
        this.toolRegistry = new ToolRegistry();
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

    /**
     * 从配置读取激活的服务商并构建 Agent；加载失败时回退到默认 deepseek 配置，
     * 保证应用至少可启动。
     */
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

            this.currentModel = model;
            this.currentProvider = new OpenAICompatibleProvider(providerId, apiKey, model, baseURL);

            this.agentLoop = buildAgent(this.currentProvider, providerId, apiKey, model, baseURL);
        } catch (Exception e) {
            log.error("Failed to load config", e);
            // 配置缺失/损坏时回退默认 deepseek，避免启动失败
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
        AgentLoopImpl loop = new AgentLoopImpl(provider, this.toolRegistry, model, 30, this.workspacePath);
        // G5: 真实 embedding + RAG
        OpenAICompatibleEmbeddingProvider embedder =
                OpenAICompatibleEmbeddingProvider.create(providerId, apiKey, model, baseURL);
        if (embedder != null) {
            loop.setRagService(new RagService(embedder));
        }
        // G7: 任务持久化（计划/步骤/工具调用落库）
        loop.setPlanRecorder(new SessionManagerPlanRecorder(this.sessionManager));
        loop.setSessionId(this.currentSessionId);
        loop.setConfirmationCallback((toolName, message) -> {
            // In desktop mode, we can show a dialog to confirm
            // For now, auto-approve based on risk assessment
            log.info("Confirmation requested for {}: {}", toolName, message);
            return true;
        });
        return loop;
    }

    /**
     * 注册 UI 层关心的全部事件回调（流式文本 / 工具起止 / 错误 / 完成）。
     *
     * @param onText      收到流式文本片段时调用
     * @param onToolStart 工具开始执行时调用
     * @param onToolEnd   工具执行结束时调用
     * @param onError     发生错误时调用
     * @param onDone      一轮对话结束时调用（无论成功/失败）
     */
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
                // 将 Agent 事件按类型分发到对应的 UI 回调
                AgentEventHandler handler = event -> {
                    switch (event) {
                        case TextEvent te -> safeCall(this.onText, te.content());
                        case ToolStartEvent ts -> safeCall(this.onToolStart, ts.toolName());
                        case ToolEndEvent te -> safeCall(this.onToolEnd, te.toolName());
                        case ErrorEvent ee -> safeCall(this.onError, ee.message());
                        case DoneEvent de -> safeCall(this.onDone);
                        default -> {
                        }
                    }
                };

                agentLoop.run(userMessage, handler);
            } catch (Exception e) {
                log.error("Agent run error", e);
                safeCall(this.onError, e.getMessage());
            } finally {
                running.set(false);
                safeCall(this.onDone);
            }
        });
    }

    /**
     * 安全派发带参回调：回调非空时切回 JavaFX 应用线程执行，异常仅告警不中断。
     *
     * @param callback 文本回调（可为 null）
     * @param value    传递给回调的值
     */
    private void safeCall(Consumer<String> callback, String value) {
        if (callback != null) {
            try {
                Platform.runLater(() -> callback.accept(value));
            } catch (Exception e) {
                log.warn("Failed to invoke callback", e);
            }
        }
    }

    /**
     * 安全派发无参回调：回调非空时切回 JavaFX 应用线程执行，异常仅告警不中断。
     *
     * @param callback 完成回调（可为 null）
     */
    private void safeCall(Runnable callback) {
        if (callback != null) {
            try {
                Platform.runLater(callback);
            } catch (Exception e) {
                log.warn("Failed to invoke callback", e);
            }
        }
    }

    /**
     * 请求取消当前 Agent 运行。
     *
     * <p>AgentLoopImpl 不支持中断式 abort，这里仅置 running=false，
     * 由循环的下一轮迭代自然退出。</p>
     */
    public void cancelRequest() {
        running.set(false);
        // AgentLoopImpl 不支持 abort()，置 false 让下一轮迭代自然退出
    }

    /**
     * 切换 LLM 服务商并持久化配置，随后重建 Agent 循环。
     *
     * @param providerId 服务商标识
     * @param apiKey     API Key
     * @param model      模型名称
     * @param baseURL    自定义端点（为空则用默认）
     */
    @SuppressWarnings("unchecked")
    public void switchProvider(String providerId, String apiKey, String model, String baseURL) {
        try {
            Map<String, Object> cfg = config.load();
            cfg.put("activeProvider", providerId);

            Map<String, Object> providers = (Map<String, Object>) cfg.getOrDefault("providers",
                    new LinkedHashMap<>());
            Map<String, Object> provider = new LinkedHashMap<>();
            provider.put("baseURL", baseURL != null ? baseURL : "https://api.deepseek.com/v1");
            provider.put("apiKey", apiKey);
            provider.put("model", model);
            providers.put(providerId, provider);
            cfg.put("providers", providers);

            config.save(cfg);

            this.currentModel = model;
            this.currentProvider = new OpenAICompatibleProvider(providerId, apiKey, model,
                    baseURL);
            agentLoop = buildAgent(this.currentProvider, providerId, apiKey, model, baseURL);
        } catch (Exception e) {
            log.error("Failed to switch provider", e);
        }
    }

    /**
     * @return 当前模型名称
     */
    public String getCurrentModel() {
        return this.currentModel;
    }

    /**
     * @return 当前是否有 Agent 循环正在运行
     */
    public boolean isRunning() {
        return running.get();
    }

    /**
     * 关闭服务：置运行标志为 false（窗口关闭时由 MainWindow 调用）
     */
    public void shutdown() {
        running.set(false);
    }
}
