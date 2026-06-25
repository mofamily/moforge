package com.aitool.core.mcp;

import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;

import java.util.Map;

/**
 * MCP Manager 单元测试 -- 验证配置解析和代理工具注册。
 */
class McpManagerTest {

    @Test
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
    void testParseMcpServersEmpty() {
        Map<String, String> configs1 = McpManager.parseMcpServers("");
        assertTrue(configs1.isEmpty());

        Map<String, String> configs2 = McpManager.parseMcpServers("# Behavior\nprefer: ts\n# Settings\nmax_tokens: 2048\n");
        assertTrue(configs2.isEmpty());
    }
}
