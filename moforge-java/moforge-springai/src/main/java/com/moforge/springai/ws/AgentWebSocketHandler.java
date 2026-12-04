package com.moforge.springai.ws;

import org.springframework.web.socket.CloseStatus;
import org.springframework.web.socket.WebSocketHandler;
import org.springframework.web.socket.WebSocketSession;

/**
 * AgentWebSocketHandler 接口。
 *
 * @author jizhen
 * @CreateDate: 2026/9/18 19:20
 * @Version: 1.0
 */
public interface AgentWebSocketHandler extends WebSocketHandler {

    void afterConnectionEstablished(WebSocketSession session);

    void afterConnectionClosed(WebSocketSession session, CloseStatus status);
}
