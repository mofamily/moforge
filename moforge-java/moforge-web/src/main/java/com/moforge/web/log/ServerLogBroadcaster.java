package com.moforge.web.log;

/**
 * ServerLogBroadcaster 接口。
 *
 * @author jizhen
 * @CreateDate: 2026/9/18 19:20
 * @Version: 1.0
 */
public interface ServerLogBroadcaster {

    void broadcast(LogBridge.LogEntry entry);
}
