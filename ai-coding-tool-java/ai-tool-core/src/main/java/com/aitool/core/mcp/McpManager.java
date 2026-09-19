package com.aitool.core.mcp;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;

import java.io.BufferedReader;
import java.io.IOException;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.TimeUnit;
import java.util.function.Function;

/**
 * MCP Stdio Transport -- 通过子进程 stdio 与 MCP 服务器通信 (JSON-RPC 2.0)。
 *
 * @author jizhen
 * @CreateDate: 2026/9/17 03:55
 * @Version: 1.0
 */
class McpStdioTransport {
    /**
     * 启动的 MCP 服务器子进程
     */
    private Process proc;
    /**
     * 自增请求 ID 生成器；每条 JSON-RPC 请求携带唯一 id 以便匹配响应
     */
    private int requestId = 0;
    /**
     * 未决请求表：请求 id → 对应的 CompletableFuture，响应到达后据此唤醒调用方
     */
    private final Map<Integer, CompletableFuture<JsonNode>> pending = new LinkedHashMap<>();
    /**
     * JSON 序列化器
     */
    private final ObjectMapper mapper = new ObjectMapper();
    /**
     * 子进程 stdout 行读取缓冲（按行解析 JSON-RPC 帧）
     */
    private final StringBuilder buffer = new StringBuilder();

    /**
     * 启动 MCP 子进程并拉起后台读取线程，持续消费 stdout 中的 JSON-RPC 行帧。
     */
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
                    // Content-Type 行为可选 HTTP 风格头，非 JSON-RPC 帧，跳过只解析紧跟的 JSON 主体
                    if (line.startsWith("Content-Type:")) continue;
                    dispatch(line.trim());
                }
            } catch (IOException ignored) {
            }
        });
        reader.setDaemon(true);
        reader.start();
    }

    /**
     * 发送一条 JSON-RPC 请求并等待对应响应。
     *
     * <p>请求以 {@code "Content-Type: application/json"} 头帧 + JSON 体的形式写入子进程 stdin；
     * 返回的 Future 在子进程回送同 id 的响应时由读取线程完成。</p>
     *
     * @param method JSON-RPC 方法名（如 initialize / tools/list）
     * @param params 方法参数节点，可为 null
     * @return 承载响应的 Future（可能以异常完成，如管道断开）
     */
    synchronized CompletableFuture<JsonNode> request(String method, JsonNode params) {
        int id = ++this.requestId;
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

    /**
     * 分发操作。
     *
     * @param line line
     */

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
        } catch (IOException ignored) {
        }
    }

    /**
     * 停止。
     *
     * @return 无返回值
     */
    void stop() {
        try {
            proc.destroyForcibly();
        } catch (Exception ignored) {
        }
        for (CompletableFuture<JsonNode> f : pending.values()) {
            f.completeExceptionally(new IOException("Transport stopped"));
        }
        pending.clear();
    }

    /**
     * 将启动命令解析为进程参数数组。
     *
     * <p>支持双引号/单引号包裹（引号内空格视为参数一部分），按空白切分；解析失败会得到错位的参数，
     * 由后续 {@code ProcessBuilder} 在启动时报错。</p>
     *
     * @param cmd 形如 {@code npx -y @modelcontextprotocol/server-xxx} 的命令行
     * @return 拆分后的参数数组
     */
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
                if (current.length() > 0) {
                    parts.add(current.toString());
                    current.setLength(0);
                }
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
    /**
     * 服务器逻辑名（来自 .aitoolrc 配置键）
     */
    final String name;
    /**
     * 启动该服务器的命令行
     */
    final String command;
    /**
     * 底层 stdio 传输层
     */
    private final McpStdioTransport transport = new McpStdioTransport();
    /**
     * JSON 序列化器
     */
    private final ObjectMapper mapper = new ObjectMapper();
    /**
     * 是否已成功完成 initialize 握手
     */
    private boolean connected = false;
    /**
     * 服务器自报信息（名称 + 版本），用于日志展示
     */
    private String serverInfo = "";

    /**
     * Mcp Client。
     *
     * @param name    name
     * @param command command
     * @return 执行结果
     */
    McpClient(String name, String command) {
        this.name = name;
        this.command = command;
    }

    /**
     * 启动传输层并发送 initialize 握手（带 10s 超时）；成功后将 connected 置 true。
     */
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

    /**
     * 列出服务器暴露的全部工具（tools/list，10s 超时），返回工具定义节点列表。
     */
    List<JsonNode> listTools() throws Exception {
        JsonNode resp = transport.request("tools/list", null).get(10, TimeUnit.SECONDS);
        if (resp.has("error")) throw new IOException("MCP tools/list failed: " + resp.get("error"));
        List<JsonNode> tools = new ArrayList<>();
        JsonNode arr = resp.get("result").get("tools");
        if (arr != null && arr.isArray()) arr.forEach(tools::add);
        return tools;
    }

    /**
     * 调用指定工具（tools/call，30s 超时）；arguments 为工具入参，返回完整响应节点。
     */
    JsonNode callTool(String toolName, JsonNode arguments) throws Exception {
        ObjectNode params = mapper.createObjectNode();
        params.put("name", toolName);
        if (arguments != null) params.set("arguments", arguments);
        return transport.request("tools/call", params).get(30, TimeUnit.SECONDS);
    }

    /**
     * disconnect。
     *
     * @return 无返回值
     */
    void disconnect() {
        connected = false;
        transport.stop();
    }

    /**
     * is Connected。
     *
     * @return 执行结果
     */
    boolean isConnected() {
        return connected;
    }

    /**
     * get Server Info。
     *
     * @return 执行结果
     */
    String getServerInfo() {
        return serverInfo;
    }
}

/**
 * MCP Manager -- 管理多个 MCP 服务器连接，提供工具代理。
 * <p>
 * 配置来源: .aitoolrc 中的 # MCP Servers 段。
 */
public class McpManager {
    /**
     * 服务器名 → 客户端实例 的注册表；未连接成功的也可能暂存，调用前以 isConnected 校验
     */
    private final Map<String, McpClient> clients = new LinkedHashMap<>();
    /**
     * JSON 序列化器（用于工具调用参数构造）
     */
    private final ObjectMapper mapper = new ObjectMapper();

    /**
     * 从文本内容解析 MCP 服务器配置。
     *
     * @param content .aitoolrc 文本内容
     * @return 服务器名 → 启动命令 的映射（仅含 # MCP 段内的 mcp_servers 条目）
     */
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

    /**
     * 连接所有服务器。
     *
     * <p>单个服务器连接失败仅记录日志、不中断其余服务器，保证局部故障不影响整体。</p>
     *
     * @param configs 服务器名 → 启动命令 的映射
     * @return 成功连接的服务器名列表
     */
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

    /**
     * 获取所有 MCP 代理工具定义。
     *
     * <p>遍历已连接服务器并拉取工具列表，每个工具包装为 Agent 可识别的定义（名称加 mcp_ 前缀、
     * 内置 handler 负责转发调用）；某服务器列表失败仅告警，不影响其他服务器。</p>
     *
     * @return 代理工具定义列表
     */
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

    /**
     * 执行 wrapTool 操作。
     *
     * @param client     客户端
     * @param serverName serverName
     * @param tool       工具
     * @return Map<String, Object> 结果
     */

    @SuppressWarnings("unchecked")
    private Map<String, Object> wrapTool(McpClient client, String serverName, JsonNode tool) {
        Map<String, Object> def = new LinkedHashMap<>();
        String toolName = "mcp_" + tool.get("name").asText();
        String desc = "[MCP/" + serverName + "] " + tool.path("description").asText("");

        def.put("name", toolName);
        def.put("description", desc);
        def.put("server", serverName);
        def.put("originalTool", tool.get("name").asText());

        def.put("handler", (Function<Map<String, Object>, Map<String, Object>>) params -> {
            try {
                ObjectNode args = mapper.createObjectNode();
                // MCP 工具入参统一以字符串传递，故将所有值转为字符串后再下发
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

    /**
     * 断开所有连接
     */
    public void disconnectAll() {
        clients.values().forEach(McpClient::disconnect);
        clients.clear();
    }

    /**
     * get Connected Servers。
     *
     * @return 执行结果
     */
    public List<String> getConnectedServers() {
        List<String> names = new ArrayList<>();
        for (var e : clients.entrySet()) {
            if (e.getValue().isConnected()) names.add(e.getKey());
        }
        return names;
    }
}
