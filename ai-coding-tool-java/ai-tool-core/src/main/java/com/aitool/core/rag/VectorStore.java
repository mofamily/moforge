package com.aitool.core.rag;

import java.util.*;
import java.util.concurrent.ConcurrentHashMap;
import java.util.stream.Collectors;

/**
 * 简易内存向量存储与相似度搜索
 *
 * 不依赖外部向量数据库（zvec/Milvus），
 * 直接在 JVM 内存中用 Cosine Similarity 做 top-K 检索。
 */
public class VectorStore {

    public static class Entry {
        public final String id;
        public final String text;
        public final double[] vector;
        public final long timestamp;

        Entry(String id, String text, double[] vector) {
            this.id = id;
            this.text = text;
            this.vector = vector;
            this.timestamp = System.currentTimeMillis();
        }
    }

    private final int dimension;
    private final Map<String, Entry> store = new ConcurrentHashMap<>();

    public VectorStore(int dimension) {
        this.dimension = dimension;
    }

    public int getDimension() { return dimension; }
    public int size() { return store.size(); }

    public void put(String id, String text, double[] vector) {
        if (vector.length != dimension) {
            throw new IllegalArgumentException(
                "vector dimension " + vector.length + " != " + dimension);
        }
        store.put(id, new Entry(id, text, vector));
    }

    public void remove(String id) {
        store.remove(id);
    }

    public void clear() {
        store.clear();
    }

    /**
     * Cosine similarity 检索 top-K 最近邻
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
