package com.aitool.web.dto;

public class ChatRequest {
    private String sessionId;
    private String message;
    private AgentConfig config;

    public String getSessionId() { return sessionId; }
    public void setSessionId(String sessionId) { this.sessionId = sessionId; }
    public String getMessage() { return message; }
    public void setMessage(String message) { this.message = message; }
    public AgentConfig getConfig() { return config; }
    public void setConfig(AgentConfig config) { this.config = config; }

    public static class AgentConfig {
        private String providerId;
        private String apiKey;
        private String model;
        private String baseURL;
        private int maxTurns;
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
