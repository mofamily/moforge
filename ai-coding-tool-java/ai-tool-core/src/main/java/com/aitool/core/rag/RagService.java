package com.aitool.core.rag;

import java.util.*;
import java.util.concurrent.ConcurrentHashMap;

/**
 * 简易 RAG 服务 — 对话轮次索引与相似对话检索
 *
 * 不依赖外部向量数据库。使用本地 VectorStore + EmbeddingProvider
 * 实现对话记忆的存储和检索。
 */
public class RagService {

    public interface EmbeddingProvider {
        double[][] embed(String[] texts) throws Exception;
        int dimension();
        String model();
    }

    private final VectorStore store;
    private final EmbeddingProvider embedder;
    private final TextChunker chunker;
    private final Map<Integer, List<String>> turnIndex = new ConcurrentHashMap<>();

    public RagService(EmbeddingProvider embedder) {
        this(embedder, 1024);
    }

    public RagService(EmbeddingProvider embedder, int chunkSize) {
        this.embedder = embedder;
        this.store = new VectorStore(embedder.dimension());
        this.chunker = new TextChunker(chunkSize, 128);
    }

    /**
     * 索引一个对话轮次，存储用户消息和助手回复
     */
    public void indexTurn(int turn, String userMessage, String assistantResponse) {
        String text = userMessage + "\n\n" + assistantResponse;
        List<TextChunker.Chunk> chunks = chunker.chunk(text, "turn_" + turn);

        List<String> chunkIds = new ArrayList<>();
        try {
            for (TextChunker.Chunk c : chunks) {
                double[][] emb = embedder.embed(new String[]{c.text});
                String id = "turn_" + turn + "_" + c.paragraphIndex + "_" + c.sentenceIndex;
                store.put(id, c.text, emb[0]);
                chunkIds.add(id);
            }
        } catch (Exception e) {
            throw new RuntimeException("Failed to embed chunks: " + e.getMessage(), e);
        }
        turnIndex.put(turn, chunkIds);
    }

    /**
     * 基于查询文本检索 top-K 最近的对话片段
     */
    public List<String> search(String queryText, int k) {
        try {
            double[][] qEmb = embedder.embed(new String[]{queryText});
            List<VectorStore.Entry> results = store.search(qEmb[0], k);
            return results.stream().map(e -> e.text).toList();
        } catch (Exception e) {
            return List.of();
        }
    }

    /**
     * 清空所有索引数据
     */
    public void clear() {
        store.clear();
        turnIndex.clear();
    }

    public int indexSize() {
        return store.size();
    }

    public int turnCount() {
        return turnIndex.size();
    }
}
