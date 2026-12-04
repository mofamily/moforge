package com.moforge.web.log;

import java.util.function.Consumer;

/**
 * 日志桥：打通 logback Appender（非 Spring 托管）与 Spring Bean（ServerLogBroadcaster）的静态通道。
 *
 * <p>logback 的 Appender 由其自身实例化，无法直接注入 Spring 容器；本类提供一个进程级静态 sink，
 * 由 {@link ServerLogBroadcaster} 在 Spring 容器就绪后置入，Appender 仅负责把日志事件投递到该 sink。
 * sink 为空时（Spring 未就绪）静默丢弃，不抛异常、不影响主流程。</p>
 *
 * @author jizhen
 * @CreateDate: 2026/9/18 17:24
 * @Version: 1.0
 */
public final class LogBridge {
    /**
     * sink。
     */

    private static volatile Consumer<LogEntry> sink;

    /**
     * Log Bridge。
     */
    private LogBridge() {
    }

    /**
     * 由 Spring 容器注入实际广播实现（进程级单例）。
     */
    public static void setSink(Consumer<LogEntry> s) {
        sink = s;
    }

    /**
     * Appender 调用：把一条日志事件投递给已注册的 sink。
     */
    public static void dispatch(String level, String message, String timestamp) {
        Consumer<LogEntry> s = sink;
        if (s != null) {
            try {
                s.accept(new LogEntry(level, message, timestamp));
            } catch (Exception ignored) { /* 广播失败不影响主流程 */ }
        }
    }

    /**
     * 单条日志事件的不可变载体。
     */
    public record LogEntry(String level, String message, String timestamp) {
    }
}
