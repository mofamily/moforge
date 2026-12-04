package com.moforge.springai.ws.impl;

import com.moforge.springai.model.Protocol;
import com.moforge.springai.ws.WsSessionRegistry;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.stereotype.Component;
import org.springframework.web.socket.TextMessage;
import org.springframework.web.socket.WebSocketSession;

import java.io.IOException;
import java.util.Map;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ConcurrentHashMap;

/**
 * WebSocket 会话注册表：维护 sessionId → {@link WebSocketSession}，并提供事件广播能力。
 * <p>同时持有每个会话的「任务计划确认门」Future（HITL 授权门）：前端确认后由
 * {@link #completePlanConfirm} 唤醒阻塞中的 Agent 循环。</p>
 *
 * @author jizhen
 * @CreateDate: 2026/9/10 00:48
 * @Version: 1.0
 */
@Component
public class WsSessionRegistryImpl implements WsSessionRegistry {

    /**
     * JSON 序列化器，用于把事件对象写为 WS 文本帧。
     */
    private final ObjectMapper objectMapper = new ObjectMapper();
    /**
     * sessionId → WebSocket 会话，用于事件下发。
     */
    private final Map<String, WebSocketSession> sessions = new ConcurrentHashMap<>();
    /**
     * sessionId → 等待前端确认的 Future（HITL 授权门）。
     */
    private final Map<String, CompletableFuture<Protocol.PlanConfirm>> planConfirms = new ConcurrentHashMap<>();

    /**
     * 注册操作。
     *
     * @param sessionId sessionId
     * @param session   会话
     */

    public void register(String sessionId, WebSocketSession session) {
        this.sessions.put(sessionId, session);
    }

    /**
     * 执行 unregister 操作。
     *
     * @param sessionId sessionId
     */

    public void unregister(String sessionId) {
        this.sessions.remove(sessionId);
        CompletableFuture<Protocol.PlanConfirm> f = this.planConfirms.remove(sessionId);
        if (f != null && !f.isDone()) {
            f.cancel(true);
        }
    }

    /**
     * is Open。
     *
     * @param sessionId session Id
     * @return 执行结果
     */
    public boolean isOpen(String sessionId) {
        WebSocketSession s = this.sessions.get(sessionId);
        return s != null && s.isOpen();
    }

    /**
     * 向指定会话下发事件。
     */
    public void send(String sessionId, Protocol.WsEvent event) {
        WebSocketSession s = this.sessions.get(sessionId);
        if (s == null || !s.isOpen()) {
            return;
        }
        try {
            s.sendMessage(new TextMessage(this.objectMapper.writeValueAsString(event)));
        } catch (IOException e) {
            // 连接已断，忽略
        }
    }

    /**
     * 注册一个等待前端确认的 Future（HITL 授权门）。
     */
    public CompletableFuture<Protocol.PlanConfirm> newPlanConfirm(String sessionId) {
        CompletableFuture<Protocol.PlanConfirm> f = new CompletableFuture<>();
        this.planConfirms.put(sessionId, f);
        return f;
    }

    /**
     * 前端确认结果到达，唤醒阻塞中的 Agent 循环。
     */
    public void completePlanConfirm(String sessionId, Protocol.PlanConfirm confirm) {
        CompletableFuture<Protocol.PlanConfirm> f = this.planConfirms.remove(sessionId);
        if (f != null) {
            f.complete(confirm);
        }
    }
}
