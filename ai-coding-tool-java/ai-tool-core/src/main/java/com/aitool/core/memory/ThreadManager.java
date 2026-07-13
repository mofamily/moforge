package com.aitool.core.memory;

import java.util.*;
import java.util.concurrent.ConcurrentHashMap;

/**
 * 线程管理器 — 将相关消息按主题聚合成「线程」，便于上下文检索与压缩。
 *
 * <p>规则：同一主题且未超长的连续消息归入同一线程；主题切换则开新线程。
 * 纯内存实现，会话级生命周期。
 */
public class ThreadManager {

    /** 单个线程：一组同主题的消息 ID。 */
    public static class Thread {
        public final String id;
        public String topic;
        public final List<String> messageIds = new ArrayList<>();

        Thread(String id, String topic) {
            this.id = id;
            this.topic = topic;
        }
    }

    private static final int MAX_THREAD_MESSAGES = 20;

    private final TopicDetector detector = new TopicDetector();
    private final List<Thread> threads = Collections.synchronizedList(new ArrayList<>());
    private final Map<String, Thread> messageThread = new ConcurrentHashMap<>();

    /** 记录一条消息，按其主题归入对应线程。 */
    public void addMessage(String messageId, String text) {
        String topic = detector.detect(text);
        Thread last = threads.isEmpty() ? null : threads.get(threads.size() - 1);
        if (last != null && last.topic.equals(topic) && last.messageIds.size() < MAX_THREAD_MESSAGES) {
            last.messageIds.add(messageId);
            messageThread.put(messageId, last);
        } else {
            Thread t = new Thread("thread_" + (threads.size() + 1), topic);
            t.messageIds.add(messageId);
            threads.add(t);
            messageThread.put(messageId, t);
        }
    }

    /** 返回全部线程（快照）。 */
    public List<Thread> getThreads() {
        return List.copyOf(threads);
    }

    /** 返回与给定文本主题相同的历史消息 ID（用于主题相关记忆检索）。 */
    public List<String> getRelatedMessageIds(String text) {
        String topic = detector.detect(text);
        List<String> ids = new ArrayList<>();
        for (Thread t : threads) {
            if (t.topic.equals(topic)) ids.addAll(t.messageIds);
        }
        return ids;
    }

    /** 查询某条消息所属线程。 */
    public Thread threadOf(String messageId) {
        return messageThread.get(messageId);
    }

    public void clear() {
        threads.clear();
        messageThread.clear();
    }
}
