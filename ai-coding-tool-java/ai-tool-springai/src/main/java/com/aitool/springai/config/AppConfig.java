package com.aitool.springai.config;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

/**
 * 应用配置模型，对应 {@code ~/.ai-coding-tool/config.json}（与 ai-tool-core / Python deepagent 共享格式）。
 * <p>支持多 provider 运行时切换（云端 DeepSeek / 通义 / OpenAI 兼容 + 本地 Ollama），本地离线优先。</p>
 *
 * @author jizhen
 * @CreateDate: 2026/9/10 00:48
 * @Version: 1.0
 */

@JsonIgnoreProperties(ignoreUnknown = true)
public class AppConfig {

    /**
     * 当前激活的 provider 名称（对应 {@link #providers} 中的 name）。
     */
    private String activeProvider = "deepseek";

    /**
     * 可用模型 provider 列表。
     */
    private List<ProviderConfig> providers = new ArrayList<>();

    /**
     * 上下文窗口保留轮数（默认 50）。
     */
    private Integer contextWindowTurns = 50;

    /**
     * 是否启用 RAG（默认 false，需 embedding 能力 provider）。
     */
    private Boolean ragEnabled = false;

    /**
     * 是否启用任务规划（默认 true）。
     */
    private Boolean taskPlanningEnabled = true;

    /**
     * 技能目录（启动时扫描载入）。
     */
    private String skillsDir = "~/.ai-coding-tool/skills";

    /**
     * 工作区根目录（前端传 workspaceDir 时优先）。
     */
    private String workspaceRoot = "";

    /**
     * 启用的 MCP server 列表（Spring AI 原生，补齐 Python 端缺失项）。
     */
    private List<McpServerConfig> mcpServers = new ArrayList<>();

    // ===== getters / setters =====

    /**
     * get Active Provider。
     *
     * @return 执行结果
     */
    public String getActiveProvider() {
        return this.activeProvider;
    }

    /**
     * set Active Provider。
     *
     * @param activeProvider active Provider
     * @return 无返回值
     */
    public void setActiveProvider(String activeProvider) {
        this.activeProvider = activeProvider;
    }

    /**
     * get Providers。
     *
     * @return 执行结果
     */
    public List<ProviderConfig> getProviders() {
        return this.providers;
    }

    /**
     * set Providers。
     *
     * @param providers providers
     * @return 无返回值
     */
    public void setProviders(List<ProviderConfig> providers) {
        this.providers = providers;
    }

    /**
     * get Context Window Turns。
     *
     * @return 执行结果
     */
    public Integer getContextWindowTurns() {
        return this.contextWindowTurns;
    }

    /**
     * set Context Window Turns。
     *
     * @param contextWindowTurns context Window Turns
     * @return 无返回值
     */
    public void setContextWindowTurns(Integer contextWindowTurns) {
        this.contextWindowTurns = contextWindowTurns;
    }

    /**
     * get Rag Enabled。
     *
     * @return 执行结果
     */
    public Boolean getRagEnabled() {
        return this.ragEnabled;
    }

    /**
     * set Rag Enabled。
     *
     * @param ragEnabled rag Enabled
     * @return 无返回值
     */
    public void setRagEnabled(Boolean ragEnabled) {
        this.ragEnabled = ragEnabled;
    }

    /**
     * get Task Planning Enabled。
     *
     * @return 执行结果
     */
    public Boolean getTaskPlanningEnabled() {
        return this.taskPlanningEnabled;
    }

    /**
     * set Task Planning Enabled。
     *
     * @param taskPlanningEnabled task Planning Enabled
     * @return 无返回值
     */
    public void setTaskPlanningEnabled(Boolean taskPlanningEnabled) {
        this.taskPlanningEnabled = taskPlanningEnabled;
    }

    /**
     * get Skills Dir。
     *
     * @return 执行结果
     */
    public String getSkillsDir() {
        return this.skillsDir;
    }

    /**
     * set Skills Dir。
     *
     * @param skillsDir skills Dir
     * @return 无返回值
     */
    public void setSkillsDir(String skillsDir) {
        this.skillsDir = skillsDir;
    }

    /**
     * get Workspace Root。
     *
     * @return 执行结果
     */
    public String getWorkspaceRoot() {
        return this.workspaceRoot;
    }

    /**
     * set Workspace Root。
     *
     * @param workspaceRoot workspace Root
     * @return 无返回值
     */
    public void setWorkspaceRoot(String workspaceRoot) {
        this.workspaceRoot = workspaceRoot;
    }

    /**
     * get Mcp Servers。
     *
     * @return 执行结果
     */
    public List<McpServerConfig> getMcpServers() {
        return this.mcpServers;
    }

    /**
     * set Mcp Servers。
     *
     * @param mcpServers mcp Servers
     * @return 无返回值
     */
    public void setMcpServers(List<McpServerConfig> mcpServers) {
        this.mcpServers = mcpServers;
    }

    /**
     * 返回当前激活的 provider 配置；找不到时返回第一个，仍为空则返回默认 DeepSeek 配置。
     */
    public ProviderConfig resolveActive() {
        if (providers == null || providers.isEmpty()) {
            return ProviderConfig.defaultDeepseek();
        }
        return providers.stream()
                .filter(p -> p.getName() != null && p.getName().equals(this.activeProvider))
                .findFirst()
                .orElse(providers.get(0));
    }

    // ===== 嵌套配置 =====

    /**
     * 单个模型 provider 配置。
     */
    @JsonIgnoreProperties(ignoreUnknown = true)
    public static class ProviderConfig {
        /**
         * 名称。
         */
        private String name = "deepseek";
        /**
         * openai=OpenAI 兼容（覆盖 DeepSeek / 通义 / OpenAI）；ollama=本地。
         */
        private String type = "openai";
        /**
         * LLM 服务商 API Key（来源配置/环境变量，禁止入库）
         */
        private String apiKey = "";
        private String baseUrl = "https://api.deepseek.com/v1";
        /**
         * 对话模型配置（含 baseUrl 与默认模型名）
         */
        private String chatModel = "deepseek-chat";
        /**
         * 向量化模型配置（用于 RAG 文本嵌入）
         */
        private String embeddingModel = "";

        /**
         * 执行 defaultDeepseek 操作。
         *
         * @return ProviderConfig 结果
         */

        public static ProviderConfig defaultDeepseek() {
            ProviderConfig p = new ProviderConfig();
            p.name = "deepseek";
            p.type = "openai";
            p.baseUrl = "https://api.deepseek.com/v1";
            p.chatModel = "deepseek-chat";
            return p;
        }

        /**
         * get Name。
         *
         * @return 执行结果
         */
        public String getName() {
            return name;
        }

        /**
         * set Name。
         *
         * @param name name
         * @return 无返回值
         */
        public void setName(String name) {
            this.name = name;
        }

        /**
         * get Type。
         *
         * @return 执行结果
         */
        public String getType() {
            return type;
        }

        /**
         * set Type。
         *
         * @param type type
         * @return 无返回值
         */
        public void setType(String type) {
            this.type = type;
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
         * get Base Url。
         *
         * @return 执行结果
         */
        public String getBaseUrl() {
            return baseUrl;
        }

        /**
         * set Base Url。
         *
         * @param baseUrl base Url
         * @return 无返回值
         */
        public void setBaseUrl(String baseUrl) {
            this.baseUrl = baseUrl;
        }

        /**
         * get Chat Model。
         *
         * @return 执行结果
         */
        public String getChatModel() {
            return chatModel;
        }

        /**
         * set Chat Model。
         *
         * @param chatModel chat Model
         * @return 无返回值
         */
        public void setChatModel(String chatModel) {
            this.chatModel = chatModel;
        }

        /**
         * get Embedding Model。
         *
         * @return 执行结果
         */
        public String getEmbeddingModel() {
            return embeddingModel;
        }

        /**
         * set Embedding Model。
         *
         * @param embeddingModel embedding Model
         * @return 无返回值
         */
        public void setEmbeddingModel(String embeddingModel) {
            this.embeddingModel = embeddingModel;
        }
    }

    /**
     * MCP server 配置（stdio 传输）。
     */
    @JsonIgnoreProperties(ignoreUnknown = true)
    public static class McpServerConfig {
        /**
         * 名称。
         */
        private String name = "";
        /**
         * 是否启用。
         */
        private boolean enabled = false;
        /**
         * 待执行的命令行字符串（工具调用入参）
         */
        private String command = "";
        /**
         * 命令行参数列表（按空格切分后的 token）
         */
        private List<String> args = new ArrayList<>();
        /**
         * 子进程环境变量映射（覆盖/补充父进程环境）
         */
        private Map<String, String> env = new HashMap<>();

        /**
         * get Name。
         *
         * @return 执行结果
         */
        public String getName() {
            return name;
        }

        /**
         * set Name。
         *
         * @param name name
         * @return 无返回值
         */
        public void setName(String name) {
            this.name = name;
        }

        /**
         * is Enabled。
         *
         * @return 执行结果
         */
        public boolean isEnabled() {
            return enabled;
        }

        /**
         * set Enabled。
         *
         * @param enabled enabled
         * @return 无返回值
         */
        public void setEnabled(boolean enabled) {
            this.enabled = enabled;
        }

        /**
         * get Command。
         *
         * @return 执行结果
         */
        public String getCommand() {
            return command;
        }

        /**
         * set Command。
         *
         * @param command command
         * @return 无返回值
         */
        public void setCommand(String command) {
            this.command = command;
        }

        /**
         * get Args。
         *
         * @return 执行结果
         */
        public List<String> getArgs() {
            return args;
        }

        /**
         * set Args。
         *
         * @param args args
         * @return 无返回值
         */
        public void setArgs(List<String> args) {
            this.args = args;
        }

        /**
         * get Env。
         *
         * @return 执行结果
         */
        public Map<String, String> getEnv() {
            return env;
        }

        /**
         * set Env。
         *
         * @param String String
         * @param env    env
         * @return 无返回值
         */
        public void setEnv(Map<String, String> env) {
            this.env = env;
        }
    }
}
