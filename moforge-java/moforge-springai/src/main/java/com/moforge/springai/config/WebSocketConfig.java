package com.moforge.springai.config;

import com.moforge.springai.ws.AgentWebSocketHandler;
import org.springframework.context.annotation.Configuration;
import org.springframework.web.socket.config.annotation.EnableWebSocket;
import org.springframework.web.socket.config.annotation.WebSocketConfigurer;
import org.springframework.web.socket.config.annotation.WebSocketHandlerRegistry;

/**
 * WebSocket 配置：把 {@link AgentWebSocketHandler} 挂载到 {@code /ws/chat}。
 * <p>路径与 Python deepagent 完全一致，因此现有 Vue 前端无需任何改动即可连接。</p>
 *
 * @author jizhen
 * @CreateDate: 2026/9/10 00:48
 * @Version: 1.0
 */
@Configuration
@EnableWebSocket
public class WebSocketConfig implements WebSocketConfigurer {

    /**
     * WebSocket 处理器（由 Spring 注入，挂载到 /ws/chat）。
     */
    private final AgentWebSocketHandler handler;

    /**
     * Web Socket Config。
     *
     * @param handler handler
     */
    public WebSocketConfig(AgentWebSocketHandler handler) {
        this.handler = handler;
    }

    /**
     * 注册 WebSocket 处理器到 {@code /ws/chat}，允许跨域连接。
     *
     * @param registry WebSocket 处理器注册表
     */
    @Override
    public void registerWebSocketHandlers(WebSocketHandlerRegistry registry) {
        registry.addHandler(this.handler, "/ws/chat").setAllowedOrigins("*");
    }
}
