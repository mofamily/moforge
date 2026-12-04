package com.moforge.core.llm;

import com.moforge.core.rag.RagService;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.LinkedHashMap;
import java.util.Map;

/**
 * OpenAI 兼容协议的 Embedding Provider 实现（G5 补齐）。
 * <p>
 * 实现 RagService.EmbeddingProvider 接口，真实调用各服务商的
 * /embeddings 端点把文本转成向量，替换此前缺失的 embedder。
 * <p>
 * 各服务商差异：
 * - 智谱 GLM：模型 embedding-3，维度 2048，需在请求体带 "dimensions" 参数
 * - 通义千问：模型 text-embedding-v3，维度 1024
 * - DeepSeek：模型 embedding-2，维度 1536
 * - OpenAI：模型 text-embedding-3-small，维度 1536
 * - Ollama：本地模型默认不提供 embedding 端点，工厂返回 null（跳过 RAG）
 *
 * @author jizhen
 * @CreateDate: 2026/9/17 03:55
 * @Version: 1.0
 */
public class OpenAICompatibleEmbeddingProvider implements RagService.EmbeddingProvider {

    /**
     * 复用的 HTTP 客户端，连接超时 30s。
     */
    private final HttpClient httpClient;
    /**
     * JSON 序列化/反序列化工具。
     */
    private final ObjectMapper objectMapper = new ObjectMapper();
    /**
     * API 密钥（Bearer 鉴权）。
     */
    private final String apiKey;
    /**
     * API 端点基础 URL（已去除结尾斜杠）。
     */
    private final String baseURL;
    /**
     * 当前使用的 embedding 模型名。
     */
    private final String model;
    /**
     * 向量维度，用于校验返回长度并与向量存储对齐。
     */
    private final int dimension;
    /**
     * 是否在请求体携带 "dimensions" 参数（智谱 GLM 必需，其余服务商忽略）。
     */
    private final boolean useDimensionsParam;

    /**
     * 构造 embedding Provider。
     *
     * @param apiKey             API 密钥
     * @param baseURL            端点基础 URL（如 https://api.deepseek.com/v1）
     * @param model              embedding 模型名
     * @param dimension          向量维度
     * @param useDimensionsParam 是否发送 dimensions 参数（部分服务商必需）
     */
    public OpenAICompatibleEmbeddingProvider(String apiKey, String baseURL, String model,
                                             int dimension, boolean useDimensionsParam) {
        this.apiKey = apiKey;
        this.baseURL = baseURL.endsWith("/") ? baseURL.substring(0, baseURL.length() - 1) : baseURL;
        this.model = model;
        this.dimension = dimension;
        this.useDimensionsParam = useDimensionsParam;
        this.httpClient = HttpClient.newBuilder()
                .connectTimeout(Duration.ofSeconds(30))
                .build();
    }

    /**
     * 批量将文本转换为向量。
     *
     * <p>调用服务商的 /embeddings 端点，按输入顺序返回等长的 double[] 向量；
     * 各服务商返回维度需与 {@code dimension} 一致。</p>
     *
     * @param texts 待向量化文本数组
     * @return 与 texts 等长的二维向量数组（每行一个 embedding）
     * @throws Exception HTTP 异常或返回格式异常（非 200、缺少 data/embedding 等）
     */
    @Override
    public double[][] embed(String[] texts) throws Exception {
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("model", model);
        body.put("input", texts);
        if (useDimensionsParam) {
            body.put("dimensions", dimension);
        }

        HttpRequest request = HttpRequest.newBuilder()
                .uri(URI.create(baseURL + "/embeddings"))
                .header("Content-Type", "application/json")
                .header("Authorization", "Bearer " + apiKey)
                .POST(HttpRequest.BodyPublishers.ofString(
                        objectMapper.writeValueAsString(body), StandardCharsets.UTF_8))
                .timeout(Duration.ofMinutes(2))
                .build();

        HttpResponse<String> response = httpClient.send(
                request, HttpResponse.BodyHandlers.ofString());

        if (response.statusCode() != 200) {
            throw new RuntimeException("Embedding API error " + response.statusCode()
                    + ": " + response.body());
        }

        JsonNode root = objectMapper.readTree(response.body());
        JsonNode data = root.get("data");
        if (data == null || !data.isArray()) {
            throw new RuntimeException("Embedding API 返回格式异常: 缺少 data 数组");
        }
        double[][] result = new double[data.size()][];
        for (int i = 0; i < data.size(); i++) {
            JsonNode embedding = data.get(i).get("embedding");
            if (embedding == null || !embedding.isArray()) {
                throw new RuntimeException("Embedding API 返回格式异常: 缺少 embedding 向量");
            }
            result[i] = new double[embedding.size()];
            for (int j = 0; j < embedding.size(); j++) {
                result[i][j] = embedding.get(j).asDouble();
            }
        }
        return result;
    }

    /**
     * 返回向量维度，供向量存储与相似度计算对齐。
     */
    @Override
    public int dimension() {
        return this.dimension;
    }

    /**
     * 返回当前使用的 embedding 模型名。
     */
    @Override
    public String model() {
        return this.model;
    }

    /**
     * 工厂方法：根据 providerName 路由到对应服务商的 embedding 端点。
     * 返回 null 表示该服务商不提供 embedding（如 Ollama），调用方应跳过 RAG。
     */
    public static OpenAICompatibleEmbeddingProvider create(
            String providerName, String apiKey, String model, String customBaseURL) {
        if (customBaseURL != null && !customBaseURL.isEmpty()) {
            return new OpenAICompatibleEmbeddingProvider(
                    apiKey, customBaseURL, model != null ? model : "text-embedding-3-small",
                    1536, false);
        }
        switch (providerName != null ? providerName.toLowerCase() : "deepseek") {
            case "zhipu":
                return new OpenAICompatibleEmbeddingProvider(
                        apiKey, "https://open.bigmodel.cn/api/paas/v4",
                        model != null ? model : "embedding-3", 2048, true);
            case "qwen":
                return new OpenAICompatibleEmbeddingProvider(
                        apiKey, "https://dashscope.aliyuncs.com/compatible-mode/v1",
                        model != null ? model : "text-embedding-v3", 1024, false);
            case "openai":
                return new OpenAICompatibleEmbeddingProvider(
                        apiKey, "https://api.openai.com/v1",
                        model != null ? model : "text-embedding-3-small", 1536, false);
            case "ollama":
                return null; // 本地模型默认无 embedding 端点
            case "deepseek":
            default:
                return new OpenAICompatibleEmbeddingProvider(
                        apiKey, "https://api.deepseek.com/v1",
                        model != null ? model : "embedding-2", 1536, false);
        }
    }
}
