package com.moforge.springai.config;

import com.moforge.springai.config.AppConfig.McpServerConfig;
import io.modelcontextprotocol.client.McpClient;
import io.modelcontextprotocol.client.McpSyncClient;
import io.modelcontextprotocol.client.transport.ServerParameters;
import io.modelcontextprotocol.client.transport.StdioClientTransport;
import io.modelcontextprotocol.json.McpJsonMapper;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.ai.mcp.SyncMcpToolCallbackProvider;
import org.springframework.ai.tool.ToolCallback;
import org.springframework.ai.tool.ToolCallbackProvider;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;

/**
 * MCP 客户端集成（对齐 Python deepagent 缺失项 + 展示 Spring AI 的 MCP 一等公民能力）。
 * <p>读取 {@code config.json#mcpServers} 中 enabled 的 server，用 Spring AI 原生 MCP client（stdio 传输）
 * 连接，并把远程工具暴露为 {@link ToolCallbackProvider}，供 {@code ReactAgentFactory} 注入 Agent。
 * 没有任何 enabled server 时返回一个空 provider（不影响主链路）。</p>
 *
 * @author jizhen
 * @CreateDate: 2026/9/10 00:48
 * @Version: 1.0
 */
@Configuration
public class McpConfig {
    /**
     * 日志记录器。
     */

    private static final Logger log = LoggerFactory.getLogger(McpConfig.class);

    /**
     * 配置服务：读取 config.json 中的 mcpServers 列表。
     */
    private final ConfigService configService;

    /**
     * Mcp Config。
     *
     * @param configService config Service
     */
    public McpConfig(ConfigService configService) {
        this.configService = configService;
    }

    /**
     * 注册 MCP 工具回调 Provider：连接所有 enabled 的 MCP server，汇总其工具为统一 Provider。
     *
     * <p>无 enabled server 时返回空 Provider（不阻塞主链路）；单个 server 连接/读工具失败仅告警跳过。</p>
     *
     * @return 封装全部 MCP 工具的 {@link ToolCallbackProvider}
     */
    @Bean
    public ToolCallbackProvider mcpToolCallbackProvider() {
        List<McpSyncClient> clients = new ArrayList<>();
        for (McpServerConfig s : configService.getConfig().getMcpServers()) {
            if (!s.isEnabled() || s.getCommand() == null || s.getCommand().isBlank()) {
                continue;
            }
            try {
                ServerParameters params = ServerParameters.builder(s.getCommand())
                        .args(s.getArgs() == null ? List.of() : s.getArgs())
                        .env(s.getEnv() == null ? Map.of() : s.getEnv())
                        .build();
                StdioClientTransport transport = new StdioClientTransport(params, McpJsonMapper.createDefault());
                McpSyncClient client = McpClient.sync(transport)
                        .requestTimeout(Duration.ofSeconds(30))
                        .build();
                client.initialize();
                clients.add(client);
                log.info("MCP server 已连接：{}", s.getName());
            } catch (Exception e) {
                log.warn("MCP server 连接失败（跳过）：{} -> {}", s.getName(), e.getMessage());
            }
        }
        if (clients.isEmpty()) {
            // 无启用的 MCP server：返回空 provider
            return (ToolCallbackProvider) () -> new ToolCallback[0];
        }
        List<ToolCallback> all = new ArrayList<>();
        for (McpSyncClient c : clients) {
            try {
                ToolCallback[] cbs = new SyncMcpToolCallbackProvider(c).getToolCallbacks();
                if (cbs != null) {
                    for (ToolCallback cb : cbs) {
                        all.add(cb);
                    }
                }
            } catch (Exception e) {
                log.warn("读取 MCP 工具失败：{}", e.getMessage());
            }
        }
        ToolCallback[] arr = all.toArray(new ToolCallback[0]);
        return (ToolCallbackProvider) () -> arr;
    }
}
