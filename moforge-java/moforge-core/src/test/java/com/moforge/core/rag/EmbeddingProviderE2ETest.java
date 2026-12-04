package com.moforge.core.rag;

import com.moforge.core.llm.OpenAICompatibleEmbeddingProvider;
import org.junit.jupiter.api.Assumptions;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.*;

/**
 * G8 - Embedding Provider 端到端测试（真实调用 /embeddings 端点）。
 * <p>
 * 这是一个外部依赖测试：需要真实的 API Key 才能执行。
 * 通过环境变量注入 Key，缺失时自动跳过（assumeTrue），
 * 保证在没有凭据的 CI / 离线环境也能正常通过。
 * <p>
 * 支持的环境变量（任选其一）：
 * - DEEPSEEK_API_KEY  : 通义/DeepSeek（默认 deepseek，模型 embedding-2）
 * - ZHIPU_API_KEY      : 智谱 GLM（模型 embedding-3，维度 2048）
 * - QWEN_API_KEY       : 通义千问（模型 text-embedding-v3，维度 1024）
 * <p>
 * 选择逻辑：存在哪个 Key 就用对应的 provider；都无则跳过。
 *
 * @author jizhen
 * @CreateDate: 2026/9/17 03:55
 * @Version: 1.0
 */
class EmbeddingProviderE2ETest {
    /**
     * DeepSeek API Key（端到端测试用，来源环境变量，禁止提交）
     */

    private static final String DEEPSEEK_API_KEY = System.getenv("DEEPSEEK_API_KEY");
    /**
     * 智谱 AI API Key（端到端测试用，来源环境变量，禁止提交）
     */
    private static final String ZHIPU_API_KEY = System.getenv("ZHIPU_API_KEY");
    /**
     * 通义千问 API Key（端到端测试用，来源环境变量，禁止提交）
     */
    private static final String QWEN_API_KEY = System.getenv("QWEN_API_KEY");

    /**
     * Cfg。
     *
     * @param provider    provider
     * @param apiKey      api Key
     * @param expectedDim expected Dim
     * @return 执行结果
     */
    private record Cfg(String provider, String apiKey, int expectedDim) {
    }

    /**
     * 解析当前可用的最优先 provider 配置，全部缺失时返回 null
     */
    private Cfg resolveCfg() {
        if (ZHIPU_API_KEY != null && !ZHIPU_API_KEY.isEmpty()) {
            return new Cfg("zhipu", ZHIPU_API_KEY, 2048);
        }
        if (QWEN_API_KEY != null && !QWEN_API_KEY.isEmpty()) {
            return new Cfg("qwen", QWEN_API_KEY, 1024);
        }
        if (DEEPSEEK_API_KEY != null && !DEEPSEEK_API_KEY.isEmpty()) {
            return new Cfg("deepseek", DEEPSEEK_API_KEY, 1536);
        }
        return null;
    }

    @Test

    /**
     * real Embedding Returns Correct Dimension。
     *
     * @return 无返回值
     */
    void realEmbeddingReturnsCorrectDimension() throws Exception {
        Cfg cfg = resolveCfg();
        Assumptions.assumeTrue(cfg != null,
                "跳过: 未配置任何 Embedding API Key 环境变量 (DEEPSEEK_API_KEY / ZHIPU_API_KEY / QWEN_API_KEY)");

        OpenAICompatibleEmbeddingProvider embedder =
                OpenAICompatibleEmbeddingProvider.create(cfg.provider, cfg.apiKey, null, null);
        assertNotNull(embedder, "embedder 工厂不应返回 null（非 Ollama）");

        assertEquals(cfg.expectedDim, embedder.dimension(),
                "维度应与 provider 约定一致");

        double[][] vectors = embedder.embed(new String[]{
                "用户想要创建一个 HTTP 接口",
                "用户希望实现文件上传功能"
        });

        assertNotNull(vectors);
        assertEquals(2, vectors.length, "应返回与输入等量的向量");
        for (double[] v : vectors) {
            assertEquals(cfg.expectedDim, v.length, "每个向量的维度应正确");
            // 向量不应全为 0（合理的 embedding 必有非零分量）
            double norm = 0;
            for (double x : v) norm += x * x;
            assertTrue(norm > 0, "embedding 向量不应为零向量");
        }
    }

    @Test

    /**
     * similar Texts Have Higher Cosine Than Unrelated。
     *
     * @return 无返回值
     */
    void similarTextsHaveHigherCosineThanUnrelated() throws Exception {
        Cfg cfg = resolveCfg();
        Assumptions.assumeTrue(cfg != null,
                "跳过: 未配置任何 Embedding API Key 环境变量 (DEEPSEEK_API_KEY / ZHIPU_API_KEY / QWEN_API_KEY)");

        OpenAICompatibleEmbeddingProvider embedder =
                OpenAICompatibleEmbeddingProvider.create(cfg.provider, cfg.apiKey, null, null);

        double[][] v = embedder.embed(new String[]{
                "如何使用 Java 读取一个文本文件",
                "Java 读取文本文件的示例代码",
                "今天天气真好适合去爬山"
        });

        double cosSimilar = cosine(v[0], v[1]);
        double cosUnrelated = cosine(v[0], v[2]);

        assertTrue(cosSimilar > cosUnrelated,
                "语义相近的文本余弦相似度应高于无关文本 (similar="
                        + String.format("%.3f", cosSimilar)
                        + ", unrelated=" + String.format("%.3f", cosUnrelated) + ")");
    }

    /**
     * 余弦相似度
     */
    private static double cosine(double[] a, double[] b) {
        double dot = 0, na = 0, nb = 0;
        for (int i = 0; i < a.length; i++) {
            dot += a[i] * b[i];
            na += a[i] * a[i];
            nb += b[i] * b[i];
        }
        if (na == 0 || nb == 0) return 0;
        return dot / (Math.sqrt(na) * Math.sqrt(nb));
    }
}
