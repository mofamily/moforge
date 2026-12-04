package com.moforge.core.rag;

import java.util.AbstractMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.stream.Collectors;

/**
 * 简易内存向量存储与相似度搜索。
 *
 * <p>不依赖外部向量数据库（zvec/Milvus），直接在 JVM 内存中用
 * Cosine Similarity 做 top-K 检索。底层 {@link ConcurrentHashMap} 保证线程安全，
 * 作为 {@link RagService} 的存储底座。
 *
 * @author jizhen
 * @CreateDate: 2026/9/17 03:55
 * @Version: 1.0
 */
public class VectorStore {

    /**
     * 单条向量记录。
     */
    public static class Entry {
        /**
         * 全局唯一 id（如 turn_3_0_1）。
         */
        public final String id;
        /**
         * 原始文本片段。
         */
        public final String text;
        /**
         * 归一化前的原始向量。
         */
        public final double[] vector;
        /**
         * 写入时间戳（毫秒），可基于它实现过期/淘汰策略。
         */
        public final long timestamp;

        /**
         * Entry。
         *
         * @param id     id
         * @param text   text
         * @param vector vector
         * @return 执行结果
         */
        Entry(String id, String text, double[] vector) {
            this.id = id;
            this.text = text;
            this.vector = vector;
            this.timestamp = System.currentTimeMillis();
        }
    }

    /**
     * 向量维度，所有写入向量必须与此一致，否则 {@link #put} 抛异常。
     */
    private final int dimension;
    /**
     * id → 记录 的并发映射。
     */
    private final Map<String, Entry> store = new ConcurrentHashMap<>();

    /**
     * Vector Store。
     *
     * @param dimension dimension
     */
    public VectorStore(int dimension) {
        this.dimension = dimension;
    }

    /**
     * @return 配置的向量维度。
     */
    public int getDimension() {
        return this.dimension;
    }

    /**
     * @return 当前存储的记录数。
     */
    public int size() {
        return store.size();
    }

    /**
     * 写入一条向量记录；维度不符抛 IllegalArgumentException。
     *
     * @param id     记录 id
     * @param text   原始文本
     * @param vector 向量（长度必须等于 dimension）
     */
    public void put(String id, String text, double[] vector) {
        if (vector.length != this.dimension) {
            throw new IllegalArgumentException("vector dimension " + vector.length + " != " + this.dimension);
        }
        store.put(id, new Entry(id, text, vector));
    }

    /**
     * 按 id 删除一条记录（不存在则忽略）。
     */
    public void remove(String id) {
        store.remove(id);
    }

    /**
     * 清空全部记录。
     */
    public void clear() {
        store.clear();
    }

    /**
     * Cosine 相似度检索 top-K 最近邻；相似度 ≤ 0 的条目被过滤。
     *
     * @param query 查询向量（长度需等于 dimension）
     * @param k     返回上限
     * @return 按相似度降序的条目列表
     */
    public List<Entry> search(double[] query, int k) {
        return store.values().stream()
                .map(e -> new AbstractMap.SimpleEntry<>(e, cosine(e.vector, query)))
                .filter(p -> p.getValue() > 0.0)
                .sorted((a, b) -> Double.compare(b.getValue(), a.getValue()))
                .limit(k)
                .map(Map.Entry::getKey)
                .collect(Collectors.toList());
    }

    /**
     * 余弦相似度：dot(a, b) / (|a| · |b|)。
     * 任一侧为零向量时返回 0.0，避免除零。
     */
    private static double cosine(double[] a, double[] b) {
        double dot = 0.0, normA = 0.0, normB = 0.0;
        for (int i = 0; i < a.length; i++) {
            dot += a[i] * b[i];
            normA += a[i] * a[i];
            normB += b[i] * b[i];
        }
        if (normA == 0.0 || normB == 0.0) return 0.0;
        return dot / (Math.sqrt(normA) * Math.sqrt(normB));
    }
}
