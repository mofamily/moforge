package com.moforge.springai.ws;

import com.moforge.springai.model.Protocol;
import org.springframework.web.socket.WebSocketSession;

import java.util.concurrent.CompletableFuture;

/**
 * WsSessionRegistry 接口。
 *
 * @author jizhen
 * @CreateDate: 2026/9/18 19:20
 * @Version: 1.0
 */
public interface WsSessionRegistry {

    void register(String sessionId, WebSocketSession session);

    void unregister(String sessionId);

    boolean isOpen(String sessionId);

    void send(String sessionId, Protocol.WsEvent event);

    CompletableFuture<Protocol.PlanConfirm> newPlanConfirm(String sessionId);

    void completePlanConfirm(String sessionId, Protocol.PlanConfirm confirm);
}
