package com.aitool.web.dto;

/**
 * 聊天请求 DTO：前端调用 /api/chat/send 时提交的负载。
 *
 * <p>包含会话 ID、用户消息文本，以及可选的模型运行配置 {@link AgentConfig}。</p>
 */
public class ChatRequest {
    /** 会话 ID，用于关联前端会话与后端 Agent 上下文。 */
    private String sessionId;
    /** 用户本轮发送的消息文本。 */
    private String message;
    /** 可选的模型与运行参数配置。 */
    private AgentConfig config;

    public String getSessionId() { return sessionId; }
    public void setSessionId(String sessionId) { this.sessionId = sessionId; }
    public String getMessage() { return message; }
    public void setMessage(String message) { this.message = message; }
    public AgentConfig getConfig() { return config; }
    public void setConfig(AgentConfig config) { this.config = config; }

    /**
     * 模型运行配置：决定使用哪个供应商、模型及执行上限。
     *
     * <p>作为 {@link ChatRequest} 的内部静态类，由前端在请求体中内嵌传入。</p>
     */
    public static class AgentConfig {
        /** 供应商标识，如 deepseek / qwen。 */
        private String providerId;
        /** API 密钥，通常由前端临时填写，不持久化。 */
        private String apiKey;
        /** 模型名，如 deepseek-chat / qwen-plus。 */
        private String model;
        /** 兼容 OpenAI 的接口地址（base URL）。 */
        private String baseURL;
        /** 单次对话最大轮数，<=0 时回退默认值。 */
        private int maxTurns;
        /** 单个工具调用超时秒数，<=0 时回退默认值。 */
        private int toolTimeout;

        public String getProviderId() { return providerId; }
        public void setProviderId(String providerId) { this.providerId = providerId; }
        public String getApiKey() { return apiKey; }
        public void setApiKey(String apiKey) { this.apiKey = apiKey; }
        public String getModel() { return model; }
        public void setModel(String model) { this.model = model; }
        public String getBaseURL() { return baseURL; }
        public void setBaseURL(String baseURL) { this.baseURL = baseURL; }
        public int getMaxTurns() { return maxTurns; }
        public void setMaxTurns(int maxTurns) { this.maxTurns = maxTurns; }
        public int getToolTimeout() { return toolTimeout; }
        public void setToolTimeout(int toolTimeout) { this.toolTimeout = toolTimeout; }
    }
}
