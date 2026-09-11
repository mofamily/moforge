package com.aitool.springai.config;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;

import java.util.ArrayList;
import java.util.List;

/**
 * 应用配置模型，对应 {@code ~/.ai-coding-tool/config.json}（与 ai-tool-core / Python deepagent 共享格式）。
 * <p>支持多 provider 运行时切换（云端 DeepSeek / 通义 / OpenAI 兼容 + 本地 Ollama），本地离线优先。</p>
 
 * @author jizhen
 * @CreateDate: 2026/9/10 00:48
 * @Version: 1.0
*/
@JsonIgnoreProperties(ignoreUnknown = true)
public class AppConfig {

    /** 当前激活的 provider 名称（对应 {@link #providers} 中的 name）。 */
    private String activeProvider = "deepseek";

    /** 可用模型 provider 列表。 */
    private List<ProviderConfig> providers = new ArrayList<>();

    /** 上下文窗口保留轮数（默认 50）。 */
    private Integer contextWindowTurns = 50;

    /** 是否启用 RAG（默认 false，需 embedding 能力 provider）。 */
    private Boolean ragEnabled = false;

    /** 是否启用任务规划（默认 true）。 */
    private Boolean taskPlanningEnabled = true;

    /** 技能目录（启动时扫描载入）。 */
    private String skillsDir = "~/.ai-coding-tool/skills";

    /** 工作区根目录（前端传 workspaceDir 时优先）。 */
    private String workspaceRoot = "";

    /** 启用的 MCP server 列表（Spring AI 原生，补齐 Python 端缺失项）。 */
    private List<McpServerConfig> mcpServers = new ArrayList<>();

    // ===== getters / setters =====

    public String getActiveProvider() {
        return activeProvider;
    }

    public void setActiveProvider(String activeProvider) {
        this.activeProvider = activeProvider;
    }

    public List<ProviderConfig> getProviders() {
        return providers;
    }

    public void setProviders(List<ProviderConfig> providers) {
        this.providers = providers;
    }

    public Integer getContextWindowTurns() {
        return contextWindowTurns;
    }

    public void setContextWindowTurns(Integer contextWindowTurns) {
        this.contextWindowTurns = contextWindowTurns;
    }

    public Boolean getRagEnabled() {
        return ragEnabled;
    }

    public void setRagEnabled(Boolean ragEnabled) {
        this.ragEnabled = ragEnabled;
    }

    public Boolean getTaskPlanningEnabled() {
        return taskPlanningEnabled;
    }

    public void setTaskPlanningEnabled(Boolean taskPlanningEnabled) {
        this.taskPlanningEnabled = taskPlanningEnabled;
    }

    public String getSkillsDir() {
        return skillsDir;
    }

    public void setSkillsDir(String skillsDir) {
        this.skillsDir = skillsDir;
    }

    public String getWorkspaceRoot() {
        return workspaceRoot;
    }

    public void setWorkspaceRoot(String workspaceRoot) {
        this.workspaceRoot = workspaceRoot;
    }

    public List<McpServerConfig> getMcpServers() {
        return mcpServers;
    }

    public void setMcpServers(List<McpServerConfig> mcpServers) {
        this.mcpServers = mcpServers;
    }

    /** 返回当前激活的 provider 配置；找不到时返回第一个，仍为空则返回默认 DeepSeek 配置。 */
    public ProviderConfig resolveActive() {
        if (providers == null || providers.isEmpty()) {
            return ProviderConfig.defaultDeepseek();
        }
        return providers.stream()
                .filter(p -> p.getName() != null && p.getName().equals(activeProvider))
                .findFirst()
                .orElse(providers.get(0));
    }

    // ===== 嵌套配置 =====

    /** 单个模型 provider 配置。 */
    @JsonIgnoreProperties(ignoreUnknown = true)
    public static class ProviderConfig {
        private String name = "deepseek";
        /** openai=OpenAI 兼容（覆盖 DeepSeek / 通义 / OpenAI）；ollama=本地。 */
        private String type = "openai";
        private String apiKey = "";
        private String baseUrl = "https://api.deepseek.com/v1";
        private String chatModel = "deepseek-chat";
        private String embeddingModel = "";

        public static ProviderConfig defaultDeepseek() {
            ProviderConfig p = new ProviderConfig();
            p.name = "deepseek";
            p.type = "openai";
            p.baseUrl = "https://api.deepseek.com/v1";
            p.chatModel = "deepseek-chat";
            return p;
        }

        public String getName() {
            return name;
        }

        public void setName(String name) {
            this.name = name;
        }

        public String getType() {
            return type;
        }

        public void setType(String type) {
            this.type = type;
        }

        public String getApiKey() {
            return apiKey;
        }

        public void setApiKey(String apiKey) {
            this.apiKey = apiKey;
        }

        public String getBaseUrl() {
            return baseUrl;
        }

        public void setBaseUrl(String baseUrl) {
            this.baseUrl = baseUrl;
        }

        public String getChatModel() {
            return chatModel;
        }

        public void setChatModel(String chatModel) {
            this.chatModel = chatModel;
        }

        public String getEmbeddingModel() {
            return embeddingModel;
        }

        public void setEmbeddingModel(String embeddingModel) {
            this.embeddingModel = embeddingModel;
        }
    }

    /** MCP server 配置（stdio 传输）。 */
    @JsonIgnoreProperties(ignoreUnknown = true)
    public static class McpServerConfig {
        private String name = "";
        private boolean enabled = false;
        private String command = "";
        private List<String> args = new ArrayList<>();
        private java.util.Map<String, String> env = new java.util.HashMap<>();

        public String getName() {
            return name;
        }

        public void setName(String name) {
            this.name = name;
        }

        public boolean isEnabled() {
            return enabled;
        }

        public void setEnabled(boolean enabled) {
            this.enabled = enabled;
        }

        public String getCommand() {
            return command;
        }

        public void setCommand(String command) {
            this.command = command;
        }

        public List<String> getArgs() {
            return args;
        }

        public void setArgs(List<String> args) {
            this.args = args;
        }

        public java.util.Map<String, String> getEnv() {
            return env;
        }

        public void setEnv(java.util.Map<String, String> env) {
            this.env = env;
        }
    }
}
