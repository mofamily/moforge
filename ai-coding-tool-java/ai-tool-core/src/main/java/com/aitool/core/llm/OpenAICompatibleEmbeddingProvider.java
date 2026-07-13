package com.aitool.core.llm;

import com.aitool.core.rag.RagService;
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
 *
 * 实现 RagService.EmbeddingProvider 接口，真实调用各服务商的
 * /embeddings 端点把文本转成向量，替换此前缺失的 embedder。
 *
 * 各服务商差异：
 * - 智谱 GLM：模型 embedding-3，维度 2048，需在请求体带 "dimensions" 参数
 * - 通义千问：模型 text-embedding-v3，维度 1024
 * - DeepSeek：模型 embedding-2，维度 1536
 * - OpenAI：模型 text-embedding-3-small，维度 1536
 * - Ollama：本地模型默认不提供 embedding 端点，工厂返回 null（跳过 RAG）
 */
public class OpenAICompatibleEmbeddingProvider implements RagService.EmbeddingProvider {

    private final HttpClient httpClient;
    private final ObjectMapper objectMapper = new ObjectMapper();
    private final String apiKey;
    private final String baseURL;
    private final String model;
    private final int dimension;
    private final boolean useDimensionsParam;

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

    @Override
    public int dimension() {
        return dimension;
    }

    @Override
    public String model() {
        return model;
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
