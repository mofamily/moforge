package com.moforge.web.log.impl;

import com.moforge.web.log.LogBridge;
import com.moforge.web.log.ServerLogBroadcaster;
import com.moforge.web.ws.AgentWebSocketHandler;
import org.springframework.stereotype.Component;

/**
 * 服务端日志广播器：将 {@link LogBridge} 收到的日志事件经 WebSocket 推送到前端运行日志面板。
 *
 * <p>在 Spring 容器初始化时把自身注册为 {@link LogBridge} 的 sink，从而把 logback 采集到的
 * {@code com.moforge} 日志实时下发到所有已连接的 Web 客户端（{@code server_log} 事件）。</p>
 *
 * @author jizhen
 * @CreateDate: 2026/9/18 17:24
 * @Version: 1.0
 */
@Component
public class ServerLogBroadcasterImpl implements ServerLogBroadcaster {
    /**
     * wsHandler。
     */

    private final AgentWebSocketHandler wsHandler;

    /**
     * Server Log Broadcaster。
     *
     * @param wsHandler ws Handler
     */
    public ServerLogBroadcasterImpl(AgentWebSocketHandler wsHandler) {
        this.wsHandler = wsHandler;
        LogBridge.setSink(this::broadcast);
    }

    /**
     * 广播单条日志到所有在线 WS 客户端。
     */
    public void broadcast(LogBridge.LogEntry entry) {
        wsHandler.broadcastServerLog(entry.level(), entry.message(), entry.timestamp());
    }
}
