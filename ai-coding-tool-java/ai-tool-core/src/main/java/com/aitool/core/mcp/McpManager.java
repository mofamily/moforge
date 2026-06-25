package com.aitool.core.mcp;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;

import java.io.*;
import java.nio.charset.StandardCharsets;
import java.util.*;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.TimeUnit;

/**
 * MCP Stdio Transport -- 通过子进程 stdio 与 MCP 服务器通信 (JSON-RPC 2.0)。
 */
class McpStdioTransport {
    private Process proc;
    private int requestId = 0;
    private final Map<Integer, CompletableFuture<JsonNode>> pending = new LinkedHashMap<>();
    private final ObjectMapper mapper = new ObjectMapper();
    private final StringBuilder buffer = new StringBuilder();

    void start(String command) throws IOException {
        String[] parts = parseCommand(command);
        ProcessBuilder pb = new ProcessBuilder(parts);
        pb.redirectErrorStream(false);
        proc = pb.start();

        Thread reader = new Thread(() -> {
            try (BufferedReader br = new BufferedReader(
                    new InputStreamReader(proc.getInputStream(), StandardCharsets.UTF_8))) {
                String line;
                while ((line = br.readLine()) != null) {
                    buffer.append(line).append('\n');
                    if (line.startsWith("Content-Type:")) continue;
                    dispatch(line.trim());
                }
            } catch (IOException ignored) { }
        });
        reader.setDaemon(true);
        reader.start();
    }

    synchronized CompletableFuture<JsonNode> request(String method, JsonNode params) {
        int id = ++requestId;
        ObjectNode req = mapper.createObjectNode();
        req.put("jsonrpc", "2.0");
        req.put("id", id);
        req.put("method", method);
        if (params != null) req.set("params", params);

        CompletableFuture<JsonNode> future = new CompletableFuture<>();
        pending.put(id, future);

        String payload = req.toString();
        String frame = "Content-Type: application/json\r\n\r\n" + payload + "\n";
        try {
            proc.getOutputStream().write(frame.getBytes(StandardCharsets.UTF_8));
            proc.getOutputStream().flush();
        } catch (IOException e) {
            pending.remove(id);
            future.completeExceptionally(e);
        }
        return future;
    }

    private void dispatch(String line) {
        try {
            JsonNode msg = mapper.readTree(line);
            if (msg.has("id") && msg.has("result")) {
                int id = msg.get("id").asInt();
                CompletableFuture<JsonNode> f = pending.remove(id);
                if (f != null) f.complete(msg);
            } else if (msg.has("id") && msg.has("error")) {
                int id = msg.get("id").asInt();
                CompletableFuture<JsonNode> f = pending.remove(id);
                if (f != null) f.complete(msg);
            }
        } catch (IOException ignored) { }
    }

    void stop() {
        try { proc.destroyForcibly(); } catch (Exception ignored) { }
        for (CompletableFuture<JsonNode> f : pending.values()) {
            f.completeExceptionally(new IOException("Transport stopped"));
        }
        pending.clear();
    }

    private static String[] parseCommand(String cmd) {
        List<String> parts = new ArrayList<>();
        StringBuilder current = new StringBuilder();
        boolean inQuote = false;
        char quoteChar = 0;
        for (int i = 0; i < cmd.length(); i++) {
            char ch = cmd.charAt(i);
            if (inQuote) {
                if (ch == quoteChar) inQuote = false;
                else current.append(ch);
            } else if (ch == '"' || ch == '\'') {
                inQuote = true;
                quoteChar = ch;
            } else if (ch == ' ' || ch == '\t') {
                if (current.length() > 0) { parts.add(current.toString()); current.setLength(0); }
            } else {
                current.append(ch);
            }
        }
        if (current.length() > 0) parts.add(current.toString());
        return parts.toArray(new String[0]);
    }
}

/**
 * MCP Client -- 在 transport 之上提供 MCP 协议操作。
 */
class McpClient {
    final String name;
    final String command;
    private final McpStdioTransport transport = new McpStdioTransport();
    private final ObjectMapper mapper = new ObjectMapper();
    private boolean connected = false;
    private String serverInfo = "";

    McpClient(String name, String command) { this.name = name; this.command = command; }

    void connect() throws Exception {
        transport.start(command);
        ObjectNode params = mapper.createObjectNode();
        params.put("protocolVersion", "2024-11-05");
        params.set("capabilities", mapper.createObjectNode().putObject("tools"));
        ObjectNode clientInfo = mapper.createObjectNode();
        clientInfo.put("name", "ai-coding-tool/" + name);
        clientInfo.put("version", "0.1.0");
        params.set("clientInfo", clientInfo);

        JsonNode resp = transport.request("initialize", params).get(10, TimeUnit.SECONDS);
        if (resp.has("error")) throw new IOException("MCP initialize failed: " + resp.get("error"));
        JsonNode si = resp.get("result").get("serverInfo");
        if (si != null) serverInfo = si.get("name").asText() + " v" + si.get("version").asText();
        connected = true;
    }

    List<JsonNode> listTools() throws Exception {
        JsonNode resp = transport.request("tools/list", null).get(10, TimeUnit.SECONDS);
        if (resp.has("error")) throw new IOException("MCP tools/list failed: " + resp.get("error"));
        List<JsonNode> tools = new ArrayList<>();
        JsonNode arr = resp.get("result").get("tools");
        if (arr != null && arr.isArray()) arr.forEach(tools::add);
        return tools;
    }

    JsonNode callTool(String toolName, JsonNode arguments) throws Exception {
        ObjectNode params = mapper.createObjectNode();
        params.put("name", toolName);
        if (arguments != null) params.set("arguments", arguments);
        return transport.request("tools/call", params).get(30, TimeUnit.SECONDS);
    }

    void disconnect() { connected = false; transport.stop(); }
    boolean isConnected() { return connected; }
    String getServerInfo() { return serverInfo; }
}

/**
 * MCP Manager -- 管理多个 MCP 服务器连接，提供工具代理。
 *
 * 配置来源: .aitoolrc 中的 # MCP Servers 段。
 */
public class McpManager {
    private final Map<String, McpClient> clients = new LinkedHashMap<>();
    private final ObjectMapper mapper = new ObjectMapper();

    /** 从文本内容解析 MCP 服务器配置 */
    public static Map<String, String> parseMcpServers(String content) {
        Map<String, String> configs = new LinkedHashMap<>();
        boolean inMcpSection = false;

        for (String line : content.split("\n")) {
            String trimmed = line.trim();
            if (trimmed.startsWith("# ") && trimmed.toLowerCase().contains("mcp")) {
                inMcpSection = true;
                continue;
            }
            if (trimmed.startsWith("# ") && inMcpSection) {
                inMcpSection = false;
                continue;
            }
            if (!inMcpSection) continue;
            if (trimmed.matches("^mcp_servers\\s*:\\s*$")) continue;

            int colon = trimmed.indexOf(':');
            if (colon > 0) {
                String name = trimmed.substring(0, colon).trim();
                String command = trimmed.substring(colon + 1).trim();
                if (!name.isEmpty() && !command.isEmpty()) configs.put(name, command);
            }
        }
        return configs;
    }

    /** 连接所有服务器 */
    public List<String> connectAll(Map<String, String> configs) {
        List<String> connected = new ArrayList<>();
        for (var entry : configs.entrySet()) {
            McpClient client = new McpClient(entry.getKey(), entry.getValue());
            clients.put(entry.getKey(), client);
            try {
                client.connect();
                connected.add(entry.getKey());
                System.err.println("[MCP] " + entry.getKey() + ": connected (" + client.getServerInfo() + ")");
            } catch (Exception e) {
                System.err.println("[MCP] " + entry.getKey() + ": " + e.getMessage());
            }
        }
        return connected;
    }

    /** 获取所有 MCP 代理工具定义 */
    public List<Map<String, Object>> getProxyTools() {
        List<Map<String, Object>> tools = new ArrayList<>();
        for (var entry : clients.entrySet()) {
            McpClient client = entry.getValue();
            if (!client.isConnected()) continue;
            try {
                for (JsonNode tool : client.listTools()) {
                    tools.add(wrapTool(client, entry.getKey(), tool));
                }
            } catch (Exception e) {
                System.err.println("[MCP] " + entry.getKey() + ": list tools failed: " + e.getMessage());
            }
        }
        return tools;
    }

    @SuppressWarnings("unchecked")
    private Map<String, Object> wrapTool(McpClient client, String serverName, JsonNode tool) {
        Map<String, Object> def = new LinkedHashMap<>();
        String toolName = "mcp_" + tool.get("name").asText();
        String desc = "[MCP/" + serverName + "] " + tool.path("description").asText("");

        def.put("name", toolName);
        def.put("description", desc);
        def.put("server", serverName);
        def.put("originalTool", tool.get("name").asText());

        def.put("handler", (java.util.function.Function<Map<String, Object>, Map<String, Object>>) params -> {
            try {
                ObjectNode args = mapper.createObjectNode();
                for (var p : params.entrySet()) args.put(p.getKey(), String.valueOf(p.getValue()));
                JsonNode result = client.callTool(tool.get("name").asText(), args);
                Map<String, Object> out = new LinkedHashMap<>();
                if (result.has("error") || (result.has("result")
                        && result.get("result").has("isError")
                        && result.get("result").get("isError").asBoolean())) {
                    out.put("success", false);
                    out.put("output", "");
                    out.put("error", result.toString());
                } else {
                    StringBuilder text = new StringBuilder();
                    JsonNode content = result.get("result").get("content");
                    if (content != null && content.isArray()) {
                        for (JsonNode c : content) {
                            if ("text".equals(c.path("type").asText()) && c.has("text"))
                                text.append(c.get("text").asText()).append("\n");
                        }
                    }
                    out.put("success", true);
                    out.put("output", text.toString().trim());
                }
                return out;
            } catch (Exception e) {
                Map<String, Object> err = new LinkedHashMap<>();
                err.put("success", false);
                err.put("output", "");
                err.put("error", e.getMessage());
                return err;
            }
        });
        return def;
    }

    /** 断开所有连接 */
    public void disconnectAll() {
        clients.values().forEach(McpClient::disconnect);
        clients.clear();
    }

    public List<String> getConnectedServers() {
        List<String> names = new ArrayList<>();
        for (var e : clients.entrySet()) {
            if (e.getValue().isConnected()) names.add(e.getKey());
        }
        return names;
    }
}
