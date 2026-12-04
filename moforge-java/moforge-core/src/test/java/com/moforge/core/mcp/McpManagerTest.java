package com.moforge.core.mcp;

import org.junit.jupiter.api.Test;

import java.util.Map;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

/**
 * MCP Manager 单元测试 -- 验证配置解析和代理工具注册。
 *
 * @author jizhen
 * @CreateDate: 2026/9/17 03:55
 * @Version: 1.0
 */
class McpManagerTest {

    @Test

    /**
     * 测试：Parse Mcp Servers
     *
     * @return 无返回值
     */
    void testParseMcpServers() {
        String content = "# MCP Servers\n"
                + "mcp_servers:\n"
                + "  filesystem: npx @anthropic/mcp-server-filesystem /tmp\n"
                + "  search: npx @anthropic/mcp-server-brave-search\n";

        Map<String, String> configs = McpManager.parseMcpServers(content);

        assertEquals(2, configs.size());
        assertEquals("npx @anthropic/mcp-server-filesystem /tmp", configs.get("filesystem"));
        assertEquals("npx @anthropic/mcp-server-brave-search", configs.get("search"));
    }

    @Test

    /**
     * 测试：Parse Mcp Servers With Comments
     *
     * @return 无返回值
     */
    void testParseMcpServersWithComments() {
        String content = "# Behavior\n"
                + "prefer: java\n"
                + "# MCP Servers\n"
                + "mcp_servers:\n"
                + "  db: mcp-server-postgres\n"
                + "# Settings\n"
                + "max_tokens: 4096\n";

        Map<String, String> configs = McpManager.parseMcpServers(content);

        assertEquals(1, configs.size());
        assertEquals("mcp-server-postgres", configs.get("db"));
    }

    @Test

    /**
     * 测试：Parse Mcp Servers Empty
     *
     * @return 无返回值
     */
    void testParseMcpServersEmpty() {
        Map<String, String> configs1 = McpManager.parseMcpServers("");
        assertTrue(configs1.isEmpty());

        Map<String, String> configs2 = McpManager.parseMcpServers("# Behavior\nprefer: ts\n# Settings\nmax_tokens: 2048\n");
        assertTrue(configs2.isEmpty());
    }
}
