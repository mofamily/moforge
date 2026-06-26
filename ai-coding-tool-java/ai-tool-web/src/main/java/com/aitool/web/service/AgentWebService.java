package com.aitool.web.service;

import com.aitool.web.dto.ChatRequest;
import com.aitool.web.ws.AgentWebSocketHandler;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;

import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

@Service
public class AgentWebService {

    private static final Logger log = LoggerFactory.getLogger(AgentWebService.class);

    private final AgentWebSocketHandler wsHandler;
    private final ExecutorService executor = Executors.newCachedThreadPool();
    private final Map<String, Runnable> activeAgents = new ConcurrentHashMap<>();

    public AgentWebService(AgentWebSocketHandler wsHandler) {
        this.wsHandler = wsHandler;
    }

    public void runAgent(String sessionId, String message, ChatRequest.AgentConfig config) {
        Runnable task = () -> {
            try {
                log.info("[Agent] Starting for session: {}, message: {}", sessionId, message);

                wsHandler.sendEvent(sessionId, "text", "收到消息: " + message);
                wsHandler.sendEvent(sessionId, "text", "\n\n> AI 编程助手正在处理你的请求...\n\n");

                // TODO: 接入 AgentLoopImpl
                // AgentLoopImpl agent = new AgentLoopImpl(provider, toolRegistry, config);
                // for (AgentEvent event : agent.run(message)) { ... }

                wsHandler.sendEvent(sessionId, "text", "Agent 核心待接入，当前为架构预览模式。\n\n");
                wsHandler.sendEvent(sessionId, "text", "### 浏览器版技术栈\n");
                wsHandler.sendEvent(sessionId, "text", "- **前端**: Vue 3 + Vite + Pinia\n");
                wsHandler.sendEvent(sessionId, "text", "- **后端**: Spring Boot 3.3 (REST + WebSocket)\n");
                wsHandler.sendEvent(sessionId, "text", "- **核心**: `ai-tool-core` - AgentLoop / ToolRegistry / SessionManager\n");
                wsHandler.sendEvent(sessionId, "text", "- **通信**: HTTP REST (CRUD) + WebSocket (实时事件流)\n");
                wsHandler.sendEvent(sessionId, "done", null);

            } catch (Exception e) {
                log.error("[Agent] Error for session: {}", sessionId, e);
                wsHandler.sendEvent(sessionId, "error", e.getMessage());
            } finally {
                activeAgents.remove(sessionId);
            }
        };

        activeAgents.put(sessionId, () -> {}); // placeholder for cancellation support
        executor.submit(task);
    }

    public void cancelAgent(String sessionId) {
        Runnable task = activeAgents.remove(sessionId);
        if (task != null) {
            wsHandler.sendEvent(sessionId, "done", "Agent cancelled");
        }
    }
}
