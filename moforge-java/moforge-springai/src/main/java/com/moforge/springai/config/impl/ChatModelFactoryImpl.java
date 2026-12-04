package com.moforge.springai.config.impl;

import com.moforge.springai.config.AppConfig;
import com.moforge.springai.config.ChatModelFactory;
import org.springframework.ai.chat.model.ChatModel;
import org.springframework.ai.document.MetadataMode;
import org.springframework.ai.embedding.EmbeddingModel;
import org.springframework.ai.ollama.OllamaChatModel;
import org.springframework.ai.ollama.OllamaEmbeddingModel;
import org.springframework.ai.ollama.api.OllamaApi;
import org.springframework.ai.ollama.api.OllamaChatOptions;
import org.springframework.ai.ollama.api.OllamaEmbeddingOptions;
import org.springframework.ai.openai.OpenAiChatModel;
import org.springframework.ai.openai.OpenAiChatOptions;
import org.springframework.ai.openai.OpenAiEmbeddingModel;
import org.springframework.ai.openai.OpenAiEmbeddingOptions;
import org.springframework.ai.openai.api.OpenAiApi;
import org.springframework.ai.retry.RetryUtils;
import org.springframework.stereotype.Service;

import java.util.concurrent.ConcurrentHashMap;

/**
 * 运行时按 provider 构建 {@link ChatModel} / {@link EmbeddingModel}。
 * <p>用 Spring AI 的 builder / 构造器 API 直接构造，支持 config.json 中切换 DeepSeek / 通义 /
 * OpenAI（均走 OpenAI 兼容端点）与 Ollama（本地离线），无需重启。结果按签名缓存，避免重复构建。</p>
 * <p><b>注意（Spring AI 1.1.x 适配）</b>：1.1 起 {@code OllamaOptions} 已废弃，聊天用
 * {@link OllamaChatOptions}、嵌入用 {@link OllamaEmbeddingOptions}（均在 {@code org.springframework.ai.ollama.api}
 * 包）；模型构造一律走 {@code .builder().openAiApi()/.ollamaApi().defaultOptions().build()} 形式。</p>
 *
 * @author jizhen
 * @CreateDate: 2026/9/10 00:48
 * @Version: 1.0
 */
@Service
public class ChatModelFactoryImpl implements ChatModelFactory {

    /**
     * 聊天模型缓存：按 provider 签名缓存，避免重复构建。
     */
    private final ConcurrentHashMap<String, ChatModel> chatCache = new ConcurrentHashMap<>();
    /**
     * 嵌入模型缓存：按 provider 签名缓存。
     */
    private final ConcurrentHashMap<String, EmbeddingModel> embedCache = new ConcurrentHashMap<>();

    /**
     * 获取（或构建并缓存）指定 provider 的聊天模型。
     *
     * @param p provider 配置（type / baseUrl / chatModel / apiKey 决定模型）
     * @return 对应的 {@link ChatModel}
     */
    public ChatModel getChatModel(AppConfig.ProviderConfig p) {
        String key = "chat:" + p.getType() + "|" + p.getBaseUrl() + "|" + p.getChatModel();
        return chatCache.computeIfAbsent(key, k -> this.buildChat(p));
    }

    /**
     * 获取（或构建并缓存）指定 provider 的嵌入模型；embeddingModel 为空时回退 chatModel。
     *
     * @param p provider 配置
     * @return 对应的 {@link EmbeddingModel}
     */
    public EmbeddingModel getEmbeddingModel(AppConfig.ProviderConfig p) {
        String emb = (p.getEmbeddingModel() == null || p.getEmbeddingModel().isBlank())
                ? p.getChatModel() : p.getEmbeddingModel();
        String key = "emb:" + p.getType() + "|" + p.getBaseUrl() + "|" + emb;
        return embedCache.computeIfAbsent(key, k -> this.buildEmbed(p, emb));
    }

    /**
     * 按 provider 构建聊天模型：ollama 走 OllamaChatModel，其余走 OpenAI 兼容端点。
     *
     * @param p provider 配置
     * @return 构建好的聊天模型
     */
    private ChatModel buildChat(AppConfig.ProviderConfig p) {
        if ("ollama".equalsIgnoreCase(p.getType())) {
            OllamaApi ollamaApi = OllamaApi.builder().baseUrl(p.getBaseUrl()).build();
            return OllamaChatModel.builder()
                    .ollamaApi(ollamaApi)
                    .defaultOptions(OllamaChatOptions.builder().model(p.getChatModel()).build())
                    .build();
        }
        OpenAiApi openAiApi = OpenAiApi.builder()
                .apiKey(p.getApiKey() == null ? "" : p.getApiKey())
                .baseUrl(p.getBaseUrl())
                .build();
        return OpenAiChatModel.builder()
                .openAiApi(openAiApi)
                .defaultOptions(OpenAiChatOptions.builder().model(p.getChatModel()).build())
                .build();
    }

    /**
     * 按 provider 构建嵌入模型：ollama 走 OllamaEmbeddingModel，其余走 OpenAI 兼容端点。
     *
     * @param p        provider 配置
     * @param embModel 嵌入模型名（已回退处理）
     * @return 构建好的嵌入模型
     */
    private EmbeddingModel buildEmbed(AppConfig.ProviderConfig p, String embModel) {
        if ("ollama".equalsIgnoreCase(p.getType())) {
            OllamaApi ollamaApi = OllamaApi.builder().baseUrl(p.getBaseUrl()).build();
            return OllamaEmbeddingModel.builder()
                    .ollamaApi(ollamaApi)
                    .defaultOptions(OllamaEmbeddingOptions.builder().model(embModel).build())
                    .build();
        }
        OpenAiApi openAiApi = OpenAiApi.builder()
                .apiKey(p.getApiKey() == null ? "" : p.getApiKey())
                .baseUrl(p.getBaseUrl())
                .build();
        return new OpenAiEmbeddingModel(openAiApi,
                MetadataMode.EMBED,
                OpenAiEmbeddingOptions.builder().model(embModel).build(),
                RetryUtils.DEFAULT_RETRY_TEMPLATE);
    }
}
