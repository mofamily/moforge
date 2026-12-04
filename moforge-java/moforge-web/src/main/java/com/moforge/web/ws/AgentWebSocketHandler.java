package com.moforge.web.ws;

import com.moforge.core.agent.TraceEntry;
import com.moforge.web.service.AgentWebService;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;
import org.springframework.web.socket.CloseStatus;
import org.springframework.web.socket.TextMessage;
import org.springframework.web.socket.WebSocketSession;
import org.springframework.web.socket.handler.TextWebSocketHandler;

import java.io.IOException;
import java.net.URI;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CopyOnWriteArraySet;

/**
 * Agent WebSocket 处理器：作为前端与后端 Agent 之间的实时事件桥。
 *
 * <p>接收客户端的连接与取消指令；将 {@link AgentWebService} 产生的
 * 文本/工具/任务计划等事件推送到对应 sessionId 下的所有客户端连接。</p>
 *
 * @author jizhen
 * @CreateDate: 2026/9/17 03:55
 * @Version: 1.0
 */
@Component
public class AgentWebSocketHandler extends TextWebSocketHandler {
    /**
     * 日志记录器。
     */

    private static final Logger log = LoggerFactory.getLogger(AgentWebSocketHandler.class);
    /**
     * JSON 对象映射器（ObjectMapper），用于结构体的序列化
     */
    private static final ObjectMapper mapper = new ObjectMapper();

    /**
     * sessionId → 该会话下所有 WebSocket 客户端连接（写时复制集合，支持并发遍历）。
     */
    private final Map<String, Set<WebSocketSession>> sessionClients = new ConcurrentHashMap<>();

    /**
     * 连接建立回调：解析会话 ID、登记客户端并回送 connected 事件。
     *
     * <p>从连接 URL 的 query 参数中提取 {@code sessionId}（缺省为 {@code default}），
     * 将当前连接加入对应会话的客户端集合，随后向前端确认连接成功。</p>
     *
     * @param session 新建立的 WebSocket 会话
     * @throws Exception 发送确认消息失败时抛出
     */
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

    /**
     * 收到客户端文本消息：目前仅识别 {@code cancel} 类型并记录日志。
     *
     * <p>真正的取消动作由前端另走 REST 接口 {@code /api/chat/cancel} 触发，
     * 此处只做日志追踪，便于排查客户端主动中断。</p>
     *
     * @param session 发送方会话
     * @param message 文本消息负载
     * @throws Exception 解析消息失败时抛出
     */
    @Override
    protected void handleTextMessage(WebSocketSession session, TextMessage message) throws Exception {
        String payload = message.getPayload();
        Map<String, Object> msg = mapper.readValue(payload, Map.class);

        if ("cancel".equals(msg.get("type"))) {
            log.info("[WS] Cancel received from client: {}", session.getId());
        }
    }

    /**
     * 连接关闭回调：从所有会话的客户端集合中移除该连接并清理空会话。
     *
     * @param session 已关闭的会话
     * @param status  关闭状态
     */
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

    /**
     * 传输异常回调：记录 WS 链路错误日志。
     *
     * @param session   出错的会话
     * @param exception 异常原因
     */
    @Override
    public void handleTransportError(WebSocketSession session, Throwable exception) {
        log.error("[WS] Transport error: {}", session.getId(), exception);
    }

    /**
     * 向指定会话推送一条事件（不带工具名）。
     *
     * @param sessionId 目标会话 ID
     * @param type      事件类型，如 text / done / error
     * @param content   事件内容（可为 null）
     */
    public void sendEvent(String sessionId, String type, String content) {
        sendEvent(sessionId, type, content, null);
    }

    /**
     * 向指定会话推送一条事件，可携带工具名。
     *
     * <p>会话无客户端时直接返回；逐客户端发送并对离线/异常连接仅告警、不中断。</p>
     *
     * @param sessionId 目标会话 ID
     * @param type      事件类型
     * @param content   事件内容（可为 null）
     * @param toolName  关联工具名（可为 null）
     */
    public void sendEvent(String sessionId, String type, String content, String toolName) {
        Set<WebSocketSession> clients = sessionClients.get(sessionId);
        if (clients == null) return;

        try {
            Map<String, Object> event = new LinkedHashMap<>();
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

    /**
     * 推送 Agent 循环轨迹事件（trace），携带完整 {@link TraceEntry} 供前端 TracePanel 回放。
     *
     * <p>与 TS 后端 {@code WSMessage} 的 {@code {type:"trace", entry}} 协议对齐，
     * 前端可共用同一套渲染逻辑。</p>
     *
     * @param sessionId 目标会话 ID
     * @param entry     轨迹条目
     */
    public void sendTraceEvent(String sessionId, TraceEntry entry) {
        sendJsonEvent(sessionId, Map.of("type", "trace", "entry", entry));
    }

    /**
     * 推送任务计划事件（task_plan），含步骤列表。
     *
     * @param sessionId 目标会话 ID
     * @param planId    计划 ID
     * @param steps     计划步骤列表
     */
    public void sendTaskPlanEvent(String sessionId, String planId, List<?> steps) {
        sendJsonEvent(sessionId, Map.of(
                "type", "task_plan",
                "planId", planId,
                "steps", steps
        ));
    }

    /**
     * 推送任务计划确认事件（task_plan_confirm），等待前端确认。
     *
     * @param sessionId  目标会话 ID
     * @param planId     计划 ID
     * @param stepsCount 计划步骤数
     */
    public void sendTaskPlanConfirmEvent(String sessionId, String planId, int stepsCount) {
        sendJsonEvent(sessionId, Map.of(
                "type", "task_plan_confirm",
                "planId", planId,
                "stepsCount", stepsCount
        ));
    }

    /**
     * 推送单步执行事件（task_step），反映计划某步骤的状态变化。
     *
     * @param sessionId 目标会话 ID
     * @param planId    计划 ID
     * @param stepId    步骤 ID
     * @param stepIndex 步骤序号（从 0 起）
     * @param status    步骤状态，如 running / done / failed
     * @param detail    步骤详情（可为 null）
     * @param result    步骤结果（可为 null）
     */
    public void sendTaskStepEvent(String sessionId, String planId, String stepId,
                                  int stepIndex, String status, String detail, String result) {
        Map<String, Object> data = new LinkedHashMap<>();
        data.put("type", "task_step");
        data.put("planId", planId);
        data.put("stepId", stepId);
        data.put("stepIndex", stepIndex);
        data.put("status", status);
        if (detail != null) data.put("detail", detail);
        if (result != null) data.put("result", result);
        sendJsonEvent(sessionId, data);
    }

    /**
     * 推送任务暂停事件（task_pause），说明暂停原因。
     *
     * @param sessionId 目标会话 ID
     * @param planId    计划 ID
     * @param stepId    暂停所在步骤 ID
     * @param reason    暂停原因
     * @param message   给前端的提示信息
     */
    public void sendTaskPauseEvent(String sessionId, String planId, String stepId,
                                   String reason, String message) {
        Map<String, Object> data = new LinkedHashMap<>();
        data.put("type", "task_pause");
        data.put("planId", planId);
        data.put("stepId", stepId);
        data.put("reason", reason);
        data.put("message", message);
        sendJsonEvent(sessionId, data);
    }

    /**
     * 推送任务完成事件（task_done）。
     *
     * @param sessionId 目标会话 ID
     * @param planId    计划 ID
     * @param status    完成状态（可为 null）
     */
    public void sendTaskDoneEvent(String sessionId, String planId, String status) {
        Map<String, Object> data = new LinkedHashMap<>();
        data.put("type", "task_done");
        data.put("planId", planId);
        if (status != null) data.put("status", status);
        sendJsonEvent(sessionId, data);
    }

    /**
     * 内部工具：将任意事件 Map 序列化并广播给该会话的在线客户端。
     *
     * @param sessionId 目标会话 ID
     * @param data      事件数据（已含 type 字段）
     */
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

    /**
     * 广播一条后端运行时日志到所有在线客户端（运行日志面板数据源）。
     *
     * <p>与 TS 后端 {@code server_log} 事件协议对齐：{@code {type, level, message, timestamp}}。
     * 日志为后端全局信息，故向所有会话连接广播，而非限定单一 sessionId。</p>
     *
     * @param level     日志级别（info/debug/warn/error）
     * @param message   日志内容
     * @param timestamp ISO-8601 时间戳
     */
    public void broadcastServerLog(String level, String message, String timestamp) {
        Map<String, Object> data = new LinkedHashMap<>();
        data.put("type", "server_log");
        data.put("level", level);
        data.put("message", message);
        data.put("timestamp", timestamp);
        String json;
        try {
            json = mapper.writeValueAsString(data);
        } catch (Exception e) {
            return;
        }
        TextMessage msg = new TextMessage(json);
        for (Set<WebSocketSession> clients : sessionClients.values()) {
            for (WebSocketSession client : clients) {
                if (client.isOpen()) {
                    try {
                        client.sendMessage(msg);
                    } catch (IOException e) {
                        log.warn("[WS] Failed to broadcast server_log to client: {}", client.getId());
                    }
                }
            }
        }
    }
}
