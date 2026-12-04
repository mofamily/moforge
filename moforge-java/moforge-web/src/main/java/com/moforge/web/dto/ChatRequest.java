package com.moforge.web.dto;

/**
 * 聊天请求 DTO：前端调用 /api/chat/send 时提交的负载。
 *
 * <p>包含会话 ID、用户消息文本，以及可选的模型运行配置 {@link AgentConfig}。</p>
 *
 * @author jizhen
 * @CreateDate: 2026/9/17 03:55
 * @Version: 1.0
 */
public class ChatRequest {
    /**
     * 会话 ID，用于关联前端会话与后端 Agent 上下文。
     */
    private String sessionId;
    /**
     * 用户本轮发送的消息文本。
     */
    private String message;
    /**
     * 可选的模型与运行参数配置。
     */
    private AgentConfig config;

    /**
     * get Session Id。
     *
     * @return 执行结果
     */
    public String getSessionId() {
        return this.sessionId;
    }

    /**
     * set Session Id。
     *
     * @param sessionId session Id
     * @return 无返回值
     */
    public void setSessionId(String sessionId) {
        this.sessionId = sessionId;
    }

    /**
     * get Message。
     *
     * @return 执行结果
     */
    public String getMessage() {
        return this.message;
    }

    /**
     * set Message。
     *
     * @param message message
     * @return 无返回值
     */
    public void setMessage(String message) {
        this.message = message;
    }

    /**
     * get Config。
     *
     * @return 执行结果
     */
    public AgentConfig getConfig() {
        return this.config;
    }

    /**
     * set Config。
     *
     * @param config config
     * @return 无返回值
     */
    public void setConfig(AgentConfig config) {
        this.config = config;
    }

    /**
     * 模型运行配置：决定使用哪个供应商、模型及执行上限。
     *
     * <p>作为 {@link ChatRequest} 的内部静态类，由前端在请求体中内嵌传入。</p>
     */
    public static class AgentConfig {
        /**
         * 供应商标识，如 deepseek / qwen。
         */
        private String providerId;
        /**
         * API 密钥，通常由前端临时填写，不持久化。
         */
        private String apiKey;
        /**
         * 模型名，如 deepseek-chat / qwen-plus。
         */
        private String model;
        /**
         * 兼容 OpenAI 的接口地址（base URL）。
         */
        private String baseURL;
        /**
         * 单次对话最大轮数，<=0 时回退默认值。
         */
        private int maxTurns;
        /**
         * 单个工具调用超时秒数，<=0 时回退默认值。
         */
        private int toolTimeout;

        /**
         * get Provider Id。
         *
         * @return 执行结果
         */
        public String getProviderId() {
            return providerId;
        }

        /**
         * set Provider Id。
         *
         * @param providerId provider Id
         * @return 无返回值
         */
        public void setProviderId(String providerId) {
            this.providerId = providerId;
        }

        /**
         * get Api Key。
         *
         * @return 执行结果
         */
        public String getApiKey() {
            return apiKey;
        }

        /**
         * set Api Key。
         *
         * @param apiKey api Key
         * @return 无返回值
         */
        public void setApiKey(String apiKey) {
            this.apiKey = apiKey;
        }

        /**
         * get Model。
         *
         * @return 执行结果
         */
        public String getModel() {
            return model;
        }

        /**
         * set Model。
         *
         * @param model model
         * @return 无返回值
         */
        public void setModel(String model) {
            this.model = model;
        }

        /**
         * get Base U R L。
         *
         * @return 执行结果
         */
        public String getBaseURL() {
            return baseURL;
        }

        /**
         * set Base U R L。
         *
         * @param baseURL base U R L
         * @return 无返回值
         */
        public void setBaseURL(String baseURL) {
            this.baseURL = baseURL;
        }

        /**
         * get Max Turns。
         *
         * @return 执行结果
         */
        public int getMaxTurns() {
            return maxTurns;
        }

        /**
         * set Max Turns。
         *
         * @param maxTurns max Turns
         * @return 无返回值
         */
        public void setMaxTurns(int maxTurns) {
            this.maxTurns = maxTurns;
        }

        /**
         * get Tool Timeout。
         *
         * @return 执行结果
         */
        public int getToolTimeout() {
            return toolTimeout;
        }

        /**
         * set Tool Timeout。
         *
         * @param toolTimeout tool Timeout
         * @return 无返回值
         */
        public void setToolTimeout(int toolTimeout) {
            this.toolTimeout = toolTimeout;
        }
    }
}
