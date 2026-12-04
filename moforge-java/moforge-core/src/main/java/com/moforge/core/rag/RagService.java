package com.moforge.core.rag;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

/**
 * 简易 RAG 服务 — 对话轮次索引与语义检索。
 *
 * <p>不依赖外部向量数据库，使用本地 {@link VectorStore} + {@link EmbeddingProvider}
 * 实现对话记忆的存储与检索，作为 Agent 的「语义记忆」层。
 * 典型用法：每轮对话结束后调用 {@link #indexTurn(int, String, String)} 写记忆，
 * 回答前调用 {@link #search(String, int)} 取回相关历史片段拼进上下文。
 *
 * @author jizhen
 * @CreateDate: 2026/9/17 03:55
 * @Version: 1.0
 */
public class RagService {

    /**
     * 文本→向量 接口，由具体厂商实现（如 OpenAICompatibleEmbeddingProvider）。
     */
    public interface EmbeddingProvider {
        /**
         * 批量将文本转为向量，返回与输入等长的二维数组（每行一个向量）。
         */
        double[][] embed(String[] texts) throws Exception;

        /**
         * 该提供者的向量维度（如 OpenAI 1536、Qwen 1024），决定底层存储维度。
         */
        int dimension();

        /**
         * 提供者标识（模型名或厂商名），仅用于诊断与日志。
         */
        String model();
    }

    /**
     * 底层向量存储（内存 + Cosine 检索）。
     */
    private final VectorStore store;
    /**
     * 文本向量化提供者；为 null 时整个 RAG 退化为不可用。
     */
    private final EmbeddingProvider embedder;
    /**
     * 长文本分块器（按段落/句子切片，带重叠）。
     */
    private final TextChunker chunker;
    /**
     * 轮次序号 → 该轮产生的 chunk id 列表，便于整体清空与回溯。
     */
    private final Map<Integer, List<String>> turnIndex = new ConcurrentHashMap<>();

    /**
     * 默认分块大小（1024 字符）构造。
     */
    public RagService(EmbeddingProvider embedder) {
        this(embedder, 1024);
    }

    /**
     * 全参构造。
     *
     * @param embedder  向量提供者（必须非 null，否则后续 embed 会抛 NPE）
     * @param chunkSize 单 chunk 最大字符数，超过则按句子/硬切片
     */
    public RagService(EmbeddingProvider embedder, int chunkSize) {
        this.embedder = embedder;
        this.store = new VectorStore(embedder.dimension());
        this.chunker = new TextChunker(chunkSize, 128);
    }

    /**
     * 索引一个对话轮次：把「用户消息 + 助手回复」拼接后分块、向量化并写入存储。
     *
     * <p>任一 chunk 向量化失败时整体抛 RuntimeException，调用方应捕获或保证 embedder 可用。
     *
     * @param turn              轮次序号（建议从 1 递增）
     * @param userMessage       用户消息文本
     * @param assistantResponse 助手回复文本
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
     * 语义检索：将查询向量化后在存储中做 Cosine top-K 召回。
     *
     * <p>失败安全：embedder 异常时返回空列表，不阻断主流程。
     *
     * @param queryText 查询文本（通常是当前用户消息）
     * @param k         返回的最大片段数
     * @return 相关历史文本片段（按相似度降序）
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
     * 清空所有索引数据与轮次映射。
     */
    public void clear() {
        store.clear();
        turnIndex.clear();
    }

    /**
     * @return 存储中的 chunk 总数。
     */
    public int indexSize() {
        return store.size();
    }

    /**
     * @return 已索引的轮次总数。
     */
    public int turnCount() {
        return turnIndex.size();
    }
}
