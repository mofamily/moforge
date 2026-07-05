package com.aitool.web.ws;

import com.fasterxml.jackson.databind.ObjectMapper;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;
import org.springframework.web.socket.*;
import org.springframework.web.socket.handler.TextWebSocketHandler;

import java.io.IOException;
import java.net.URI;
import java.util.Map;
import java.util.Set;
import java.util.List;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CopyOnWriteArraySet;

@Component
public class AgentWebSocketHandler extends TextWebSocketHandler {

    private static final Logger log = LoggerFactory.getLogger(AgentWebSocketHandler.class);
    private static final ObjectMapper mapper = new ObjectMapper();

    private final Map<String, Set<WebSocketSession>> sessionClients = new ConcurrentHashMap<>();

    @Override
    public void afterConnectionEstablished(WebSocketSession session) throws Exception {
        URI uri = session.getUri();
        String sessionId = "default";
        if (uri != null && uri.getQuery() != null) {
            for (String param : uri.getQuery().split("&")) {
                String[] kv = param.split("=", 2);
                if (kv.length == 2 && "sessionId".equals(kv[0])) {
                    sessionId = kv[1];
                }
            }
        }

        sessionClients.computeIfAbsent(sessionId, k -> new CopyOnWriteArraySet<>()).add(session);

        String msg = mapper.writeValueAsString(Map.of(
                "type", "connected",
                "sessionId", sessionId,
                "message", "WebSocket connection established"
        ));
        session.sendMessage(new TextMessage(msg));

        log.info("[WS] Client connected: sessionId={}, clientId={}", sessionId, session.getId());
    }

    @Override
    protected void handleTextMessage(WebSocketSession session, TextMessage message) throws Exception {
        String payload = message.getPayload();
        Map<String, Object> msg = mapper.readValue(payload, Map.class);

        if ("cancel".equals(msg.get("type"))) {
            log.info("[WS] Cancel received from client: {}", session.getId());
        }
    }

    @Override
    public void afterConnectionClosed(WebSocketSession session, CloseStatus status) {
        sessionClients.forEach((sid, clients) -> {
            clients.remove(session);
            if (clients.isEmpty()) {
                sessionClients.remove(sid);
            }
        });
        log.info("[WS] Client disconnected: {}, status={}", session.getId(), status);
    }

    @Override
    public void handleTransportError(WebSocketSession session, Throwable exception) {
        log.error("[WS] Transport error: {}", session.getId(), exception);
    }

    public void sendEvent(String sessionId, String type, String content) {
        sendEvent(sessionId, type, content, null);
    }

    public void sendEvent(String sessionId, String type, String content, String toolName) {
        Set<WebSocketSession> clients = sessionClients.get(sessionId);
        if (clients == null) return;

        try {
            Map<String, Object> event = new java.util.LinkedHashMap<>();
            event.put("type", type);
            if (content != null) event.put("content", content);
            if (toolName != null) event.put("toolName", toolName);
            String json = mapper.writeValueAsString(event);
            TextMessage msg = new TextMessage(json);

            for (WebSocketSession client : clients) {
                if (client.isOpen()) {
                    try {
                        client.sendMessage(msg);
                    } catch (IOException e) {
                        log.warn("[WS] Failed to send to client: {}", client.getId());
                    }
                }
            }
        } catch (Exception e) {
            log.error("[WS] Failed to serialize event", e);
        }
    }

    public void sendTaskPlanEvent(String sessionId, String planId, List<?> steps) {
        sendJsonEvent(sessionId, Map.of(
            "type", "task_plan",
            "planId", planId,
            "steps", steps
        ));
    }

    public void sendTaskPlanConfirmEvent(String sessionId, String planId, int stepsCount) {
        sendJsonEvent(sessionId, Map.of(
            "type", "task_plan_confirm",
            "planId", planId,
            "stepsCount", stepsCount
        ));
    }

    public void sendTaskStepEvent(String sessionId, String planId, String stepId,
                                   int stepIndex, String status, String detail, String result) {
        Map<String, Object> data = new java.util.LinkedHashMap<>();
        data.put("type", "task_step");
        data.put("planId", planId);
        data.put("stepId", stepId);
        data.put("stepIndex", stepIndex);
        data.put("status", status);
        if (detail != null) data.put("detail", detail);
        if (result != null) data.put("result", result);
        sendJsonEvent(sessionId, data);
    }

    public void sendTaskPauseEvent(String sessionId, String planId, String stepId,
                                    String reason, String message) {
        Map<String, Object> data = new java.util.LinkedHashMap<>();
        data.put("type", "task_pause");
        data.put("planId", planId);
        data.put("stepId", stepId);
        data.put("reason", reason);
        data.put("message", message);
        sendJsonEvent(sessionId, data);
    }

    public void sendTaskDoneEvent(String sessionId, String planId, String status) {
        Map<String, Object> data = new java.util.LinkedHashMap<>();
        data.put("type", "task_done");
        data.put("planId", planId);
        if (status != null) data.put("status", status);
        sendJsonEvent(sessionId, data);
    }

    private void sendJsonEvent(String sessionId, Map<String, Object> data) {
        Set<WebSocketSession> clients = sessionClients.get(sessionId);
        if (clients == null) return;
        try {
            String json = mapper.writeValueAsString(data);
            TextMessage msg = new TextMessage(json);
            for (WebSocketSession client : clients) {
                if (client.isOpen()) {
                    try {
                        client.sendMessage(msg);
                    } catch (IOException e) {
                        log.warn("[WS] Failed to send to client: {}", client.getId());
                    }
                }
            }
        } catch (Exception e) {
            log.error("[WS] Failed to serialize event", e);
        }
    }
}
