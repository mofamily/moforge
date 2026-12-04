package com.moforge.springai.config;

import org.springframework.ai.chat.model.ChatModel;
import org.springframework.ai.embedding.EmbeddingModel;

/**
 * ChatModelFactory 接口。
 *
 * @author jizhen
 * @CreateDate: 2026/9/18 19:20
 * @Version: 1.0
 */
public interface ChatModelFactory {

    ChatModel getChatModel(AppConfig.ProviderConfig p);

    EmbeddingModel getEmbeddingModel(AppConfig.ProviderConfig p);
}
