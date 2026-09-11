package com.aitool.springai.ws;

import com.aitool.springai.agent.AgentService;
import com.aitool.springai.model.Protocol;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.stereotype.Component;
import org.springframework.web.socket.CloseStatus;
import org.springframework.web.socket.TextMessage;
import org.springframework.web.socket.WebSocketSession;
import org.springframework.web.socket.handler.TextWebSocketHandler;

import java.net.URI;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Agent WebSocket 处理器，挂载于 {@code /ws/chat?sessionId=...}。
 * <p>协议对齐前端 ws.ts：接收 {@code user_message} / {@code plan_confirm_result} / {@code cancel}，
 * 转发给 {@link AgentService}（异步执行，避免阻塞 WS 线程）。</p>
 
 * @author jizhen
 * @CreateDate: 2026/9/10 00:48
 * @Version: 1.0
*/
@Component
public class AgentWebSocketHandler extends TextWebSocketHandler {

    /** JSON 解析器，用于解析前端下发的 WS 消息。 */
    private final ObjectMapper objectMapper = new ObjectMapper();
    /** 业务入口：把 WS 消息路由到 Agent 执行链路。 */
    private final AgentService agentService;
    /** WS 会话注册表：维护连接与事件广播。 */
    private final WsSessionRegistry registry;
    /** 每个 WS 消息一个虚拟线程，避免阻塞 WS I/O 线程。 */
    private final ExecutorService executor = Executors.newVirtualThreadPerTaskExecutor();

    public AgentWebSocketHandler(AgentService agentService, WsSessionRegistry registry) {
        this.agentService = agentService;
        this.registry = registry;
    }

    @Override
    public void afterConnectionEstablished(WebSocketSession session) {
        String sessionId = extractSessionId(session);
        this.registry.register(sessionId, session);
    }

    @Override
    protected void handleTextMessage(WebSocketSession session, TextMessage message) {
        String sessionId = extractSessionId(session);
        try {
            JsonNode root = this.objectMapper.readTree(message.getPayload());
            String type = root.path("type").asText("");
            switch (type) {
                case "user_message" -> {
                    String content = root.path("content").asText("");
                    String workspaceDir = root.path("workspaceDir").asText("");
                    String sid = root.path("sessionId").asText(sessionId);
                    this.executor.submit(() -> this.agentService.handleUserMessage(sid, content, workspaceDir));
                }
                case "plan_confirm_result" -> {
                    Protocol.PlanConfirm confirm = this.objectMapper.treeToValue(root, Protocol.PlanConfirm.class);
                    this.registry.completePlanConfirm(sessionId, confirm);
                }
                case "cancel" -> this.agentService.handleCancel(sessionId);
                default -> this.registry.send(sessionId,
                        Protocol.error("未知消息类型: " + type));
            }
        } catch (Exception e) {
            this.registry.send(sessionId, Protocol.error("消息解析失败: " + e.getMessage()));
        }
    }

    @Override
    public void afterConnectionClosed(WebSocketSession session, CloseStatus status) {
        this.registry.unregister(extractSessionId(session));
    }

    private String extractSessionId(WebSocketSession session) {
        try {
            URI uri = session.getUri();
            if (uri != null) {
                String query = uri.getQuery();
                if (query != null) {
                    for (String pair : query.split("&")) {
                        String[] kv = pair.split("=", 2);
                        if (kv.length == 2 && "sessionId".equals(kv[0])) {
                            return java.net.URLDecoder.decode(kv[1], java.nio.charset.StandardCharsets.UTF_8);
                        }
                    }
                }
            }
        } catch (Exception ignored) {
            // fall through
        }
        return session.getId();
    }
}
