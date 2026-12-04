package com.moforge.web.log;

import ch.qos.logback.classic.spi.ILoggingEvent;
import ch.qos.logback.core.AppenderBase;

import java.time.Instant;

/**
 * logback Appender：把命中 {@code com.moforge} 的日志事件经 {@link LogBridge} 转发到 Web 端运行日志面板。
 *
 * <p>只负责采集与投递，不关心 WS 连接细节；实际广播由 Spring 托管的
 * {@link ServerLogBroadcaster} 完成。</p>
 *
 * @author jizhen
 * @CreateDate: 2026/9/18 17:24
 * @Version: 1.0
 */
public class WebSocketLogAppender extends AppenderBase<ILoggingEvent> {

    @Override

    /**
     * append。
     *
     * @param event event
     *
     * @return 无返回值
     */
    protected void append(ILoggingEvent event) {
        String level = event.getLevel().toString().toLowerCase();
        String message = event.getFormattedMessage();
        String timestamp = Instant.ofEpochMilli(event.getTimeStamp()).toString();
        LogBridge.dispatch(level, message, timestamp);
    }
}
