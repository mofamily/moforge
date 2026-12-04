package com.moforge.springai.memory;

/**
 * SessionMemoryService 接口。
 *
 * @author jizhen
 * @CreateDate: 2026/9/18 19:20
 * @Version: 1.0
 */
public interface SessionMemoryService {

    void recordUser(String sessionId, String text);

    void recordAssistant(String sessionId, String text);

    String historyContext(String sessionId);

    void clear(String sessionId);
}
