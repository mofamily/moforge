package com.aitool.web.service;

import com.aitool.core.agent.AgentEventHandler;
import com.aitool.core.agent.AgentLoopImpl;
import com.aitool.core.agent.TextEvent;
import com.aitool.core.agent.ToolStartEvent;
import com.aitool.core.agent.ToolEndEvent;
import com.aitool.core.agent.ErrorEvent;
import com.aitool.core.agent.DoneEvent;
import com.aitool.core.llm.LLMProvider;
import com.aitool.core.llm.OpenAICompatibleProvider;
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
                    ? agentConfig.getBaseURL() : "https://api.deepseek.com/v1";
            String apiKey = agentConfig.getApiKey() != null
                    ? agentConfig.getApiKey() : "";
            String model = agentConfig.getModel() != null
                    ? agentConfig.getModel() : "deepseek-chat";

            return new OpenAICompatibleProvider(providerId, apiKey, model, baseURL);
        } catch (Exception e) {
            log.warn("Failed to create provider from config, using default", e);
            return new OpenAICompatibleProvider("deepseek", "", "deepseek-chat",
                    "https://api.deepseek.com/v1");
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

                AgentLoopImpl agentLoop = new AgentLoopImpl(
                        provider, toolRegistry, model, maxTurns,
                        System.getProperty("user.dir"));
                agentLoop.setConfirmationCallback((toolName, confirmMsg) -> true);

                AgentEventHandler handler = event -> {
                    if (event instanceof TextEvent) {
                        wsHandler.sendEvent(sessionId, "text",
                                ((TextEvent) event).content(), null);
                    } else if (event instanceof ToolStartEvent) {
                        wsHandler.sendEvent(sessionId, "tool_start", null,
                                ((ToolStartEvent) event).toolName());
                    } else if (event instanceof ToolEndEvent) {
                        wsHandler.sendEvent(sessionId, "tool_end", null,
                                ((ToolEndEvent) event).toolName());
                    } else if (event instanceof ErrorEvent) {
                        wsHandler.sendEvent(sessionId, "error",
                                ((ErrorEvent) event).message(), null);
                    } else if (event instanceof DoneEvent) {
                        wsHandler.sendEvent(sessionId, "done", null, null);
                    }
                };

                agentLoop.run(message, handler);
            } catch (Exception e) {
                log.error("[Agent] Error for session: {}", sessionId, e);
                wsHandler.sendEvent(sessionId, "error", e.getMessage());
            } finally {
                activeAgents.remove(sessionId);
            }
        }, executor);
    }

    public void cancelAgent(String sessionId) {
        AtomicBoolean running = activeAgents.remove(sessionId);
        if (running != null) {
            running.set(false);
            wsHandler.sendEvent(sessionId, "done", null);
        }
    }
}
