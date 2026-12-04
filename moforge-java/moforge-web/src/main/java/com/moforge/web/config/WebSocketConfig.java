package com.moforge.web.config;

import com.moforge.web.ws.AgentWebSocketHandler;
import org.springframework.context.annotation.Configuration;
import org.springframework.web.socket.config.annotation.EnableWebSocket;
import org.springframework.web.socket.config.annotation.WebSocketConfigurer;
import org.springframework.web.socket.config.annotation.WebSocketHandlerRegistry;

/**
 * WebSocket 配置：注册 Agent 实时通信端点。
 *
 * <p>将 {@link AgentWebSocketHandler} 挂载到 {@code /ws/chat}，用于前端与后端 Agent
 * 之间的事件推送与取消指令。当前允许所有来源（{@code *}），便于本地开发跨端口联调。</p>
 *
 * @author jizhen
 * @CreateDate: 2026/9/17 03:55
 * @Version: 1.0
 */
@Configuration
@EnableWebSocket
public class WebSocketConfig implements WebSocketConfigurer {

    /**
     * 注入的 WebSocket 处理器，负责单聊会话的实际收发逻辑。
     */
    private final AgentWebSocketHandler wsHandler;

    /**
     * 构造器注入 {@link AgentWebSocketHandler}。
     *
     * @param wsHandler 处理实际 WS 消息的处理器
     */
    public WebSocketConfig(AgentWebSocketHandler wsHandler) {
        this.wsHandler = wsHandler;
    }

    /**
     * 注册 WebSocket 端点并放行跨域来源。
     *
     * @param registry WebSocket 处理器注册表
     */
    @Override
    public void registerWebSocketHandlers(WebSocketHandlerRegistry registry) {
        registry.addHandler(this.wsHandler, "/ws/chat")
                .setAllowedOrigins("*");
    }
}
