package com.moforge.core.llm;

import com.moforge.core.model.*;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;

import java.io.BufferedReader;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.net.InetSocketAddress;
import java.net.ProxySelector;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.Flow;
import java.util.concurrent.SubmissionPublisher;

/**
 * OpenAI 兼容协议的 LLM Provider 实现。
 * <p>
 * 使用 Java 11 内置的 java.net.http.HttpClient 发送 HTTP 请求，
 * 不依赖任何第三方 HTTP 客户端库。
 * <p>
 * 关键设计：
 * - 统一 OpenAI 兼容协议，通过 baseURL 区分不同服务商
 * - 支持流式响应（SSE - Server-Sent Events）
 * - Java 11 HttpClient 原生支持异步和流式处理
 * <p>
 * 国内支持的服务商：
 * - 通义千问 (Qwen)：    https://dashscope.aliyuncs.com/compatible-mode/v1
 * - DeepSeek：           https://api.deepseek.com/v1
 * - 智谱 GLM：           https://open.bigmodel.cn/api/paas/v4
 * - Moonshot (Kimi)：    https://api.moonshot.cn/v1
 * <p>
 * 参考：
 * - Java 11 HttpClient：https://docs.oracle.com/en/java/javase/11/docs/api/java.net.http/java/net/http/HttpClient.html
 * - SSE 规范：           https://html.spec.whatwg.org/multipage/server-sent-events.html
 * - OpenAI API 参考：    https://platform.openai.com/docs/api-reference/chat
 *
 * @author jizhen
 * @CreateDate: 2026/9/17 03:55
 * @Version: 1.0
 */
public class OpenAICompatibleProvider implements LLMProvider {

    /**
     * HTTP 客户端实例，全局复用
     */
    private final HttpClient httpClient;

    /**
     * JSON 序列化/反序列化
     */
    private final ObjectMapper objectMapper;

    /**
     * API 密钥（Bearer Token 鉴权）
     */
    private final String apiKey;

    /**
     * API 端点基础 URL
     */
    private final String baseURL;

    /**
     * 默认模型名称
     */
    private final String defaultModel;

    /**
     * @param apiKey  API 密钥
     * @param baseURL API 端点（如 https://api.deepseek.com/v1）
     * @param model   默认模型名
     */
    public OpenAICompatibleProvider(String apiKey, String baseURL, String model) {
        this(apiKey, baseURL, model, null);
    }

    /**
     * @param apiKey  API 密钥
     * @param baseURL API 端点（如 https://api.deepseek.com/v1）
     * @param model   默认模型名
     * @param proxy   代理 URL（如 http://proxy.company.com:8080）
     */
    public OpenAICompatibleProvider(String apiKey, String baseURL, String model, String proxy) {
        this.apiKey = apiKey;
        this.baseURL = baseURL.endsWith("/") ? baseURL.substring(0, baseURL.length() - 1) : baseURL;
        this.defaultModel = model;
        var builder = HttpClient.newBuilder()
                .connectTimeout(Duration.ofSeconds(30));
        // 代理支持：构造参数 > 环境变量
        String proxyUrl = proxy != null ? proxy
                : System.getenv().getOrDefault("HTTPS_PROXY",
                System.getenv().getOrDefault("HTTP_PROXY", null));
        if (proxyUrl != null && !proxyUrl.isEmpty()) {
            try {
                URI uri = URI.create(proxyUrl);
                builder.proxy(ProxySelector.of(new InetSocketAddress(uri.getHost(), uri.getPort())));
            } catch (Exception ignored) {
            }
        }
        this.httpClient = builder.build();
        this.objectMapper = new ObjectMapper();
    }

    /**
     * 流式对话。
     * <p>
     * 通过 Java 9+ 的 Flow API (Reactive Streams) 实现流式响应。
     * 调用方通过 Flow.Subscriber 订阅事件，逐块接收 LLM 输出。
     * <p>
     * 实现原理：
     * 1. 发送 HTTP POST 请求，设置 stream=true
     * 2. 服务端返回 SSE（Server-Sent Events）格式的流式数据
     * 3. 解析 SSE 的每一行，提取 data: {...} 中的 JSON
     * 4. 通过 SubmissionPublisher 发布给订阅者
     * <p>
     * SSE 数据格式示例：
     * data: {"choices":[{"delta":{"content":"你"},"index":0}]}
     * data: {"choices":[{"delta":{"content":"好"},"index":0}]}
     * data: [DONE]  ← 表示流结束
     */
    @Override
    public Flow.Publisher<ChatChunk> chat(List<Message> messages, ChatOptions options) {
        SubmissionPublisher<ChatChunk> publisher = new SubmissionPublisher<>();

        // 在后台线程中执行 HTTP 请求和流式解析
        // 使用普通线程（Java 17）；Java 21+ 可改用 Thread.startVirtualThread()
        new Thread(() -> {
            try {
                // 构造请求体 JSON
                String requestBody = buildRequestBody(messages, options);
                System.out.println("[DEBUG] 请求体: " + requestBody);

                // 构造 HTTP 请求
                HttpRequest request = HttpRequest.newBuilder()
                        .uri(URI.create(this.baseURL + "/chat/completions"))
                        .header("Content-Type", "application/json")
                        .header("Authorization", "Bearer " + this.apiKey)
                        .POST(HttpRequest.BodyPublishers.ofString(requestBody, StandardCharsets.UTF_8))
                        .timeout(Duration.ofMinutes(5))
                        .build();

                // 发送请求，获取流式响应体
                // 使用 ofInputStream 获取原始字节流，再包装为 BufferedReader 逐行解析 SSE
                HttpResponse<InputStream> response = httpClient.send(
                        request,
                        HttpResponse.BodyHandlers.ofInputStream()
                );

                int statusCode = response.statusCode();
                if (statusCode != 200) {
                    // 非 200 状态码说明请求失败，读取完整错误信息
                    String errorBody = new String(response.body().readAllBytes(), StandardCharsets.UTF_8);
                    publisher.submit(new ChatChunk("", null, "error", null));
                    // 通过 closeExceptionally 通知订阅者发生错误
                    publisher.closeExceptionally(
                            new RuntimeException("HTTP " + statusCode + ": " + errorBody)
                    );
                    return;
                }

                /*
                 * 流式解析 SSE 响应。
                 *
                 * SSE 格式要点：
                 * - 每个事件块由空行分隔
                 * - data: 行包含 JSON 数据
                 * - data: [DONE] 表示流结束
                 * - 其他行（event:、id:、retry:）可以忽略
                 *
                 * 解析策略：逐行读取，遇到 data: 开头的行就解析 JSON。
                 * 注意：JSON 中的 content 字段可能为空字符串（如工具调用时），
                 * 这是正常的，不是错误。
                 */
                BufferedReader reader = new BufferedReader(
                        new InputStreamReader(response.body(), StandardCharsets.UTF_8));
                String line;
                StringBuilder contentBuilder = new StringBuilder(); // 聚合当前消息的文本

                while ((line = reader.readLine()) != null) {
                    // 跳过非 data 行
                    if (!line.startsWith("data: ")) {
                        continue;
                    }

                    String data = line.substring(6).trim(); // 去掉 "data: " 前缀

                    // SSE 结束标记
                    if ("[DONE]".equals(data)) {
                        publisher.submit(new ChatChunk("", null, "stop", null));
                        break;
                    }

                    // 解析 JSON 数据块
                    try {
                        JsonNode chunk = objectMapper.readTree(data);
                        JsonNode choices = chunk.get("choices");
                        if (choices == null || choices.isEmpty()) {
                            continue;
                        }

                        JsonNode delta = choices.get(0).get("delta");
                        if (delta == null) {
                            continue;
                        }

                        // 提取文本内容
                        JsonNode contentNode = delta.get("content");
                        String content = (contentNode != null && !contentNode.isNull())
                                ? contentNode.asText()
                                : "";

                        // 提取 finish_reason（最后一块才有值）
                        JsonNode finishReasonNode = choices.get(0).get("finish_reason");
                        String finishReason = (finishReasonNode != null && !finishReasonNode.isNull())
                                ? finishReasonNode.asText()
                                : null;

                        // 提取工具调用（Phase 2 使用）
                        List<ToolCall> toolCalls = null;
                        JsonNode toolCallsNode = delta.get("tool_calls");
                        if (toolCallsNode != null && toolCallsNode.isArray()) {
                            toolCalls = new ArrayList<>();
                            for (JsonNode tc : toolCallsNode) {
                                JsonNode idNode = tc.get("id");
                                JsonNode funcNode = tc.get("function");
                                if (idNode != null && funcNode != null) {
                                    toolCalls.add(new ToolCall(
                                            idNode.asText(),
                                            new ToolCallFunction(
                                                    funcNode.get("name").asText(),
                                                    funcNode.get("arguments").asText()
                                            )
                                    ));
                                }
                            }
                        }

                        // 提取 token 用量（usage 可能在 delta.usage 或顶层 usage，仅最终块携带）
                        TokenUsage usage = parseUsage(chunk, delta);

                        publisher.submit(new ChatChunk(content, toolCalls, finishReason, usage));

                    } catch (Exception e) {
                        // JSON 解析失败，跳过这块数据
                        // 这种情况通常发生在 JSON 跨行分割的边界情况
                        System.err.println("[WARN] 解析 SSE 数据块失败: " + e.getMessage());
                    }
                }
                publisher.close();

            } catch (Exception e) {
                publisher.closeExceptionally(e);
            }
        }).start();

        return publisher;
    }

    /**
     * 非流式对话。
     * <p>
     * 发送一次请求，等待完整响应后返回。
     * 适用于不需要实时展示的场景。
     */
    @Override
    public ChatResponse chatSync(List<Message> messages, ChatOptions options) {
        try {
            String requestBody = buildRequestBody(messages,
                    new ChatOptions(options.model(), options.maxTokens(),
                            options.temperature(), options.tools(), false)); // stream=false

            HttpRequest request = HttpRequest.newBuilder()
                    .uri(URI.create(this.baseURL + "/chat/completions"))
                    .header("Content-Type", "application/json")
                    .header("Authorization", "Bearer " + this.apiKey)
                    .POST(HttpRequest.BodyPublishers.ofString(requestBody, StandardCharsets.UTF_8))
                    .timeout(Duration.ofMinutes(5))
                    .build();

            HttpResponse<String> response = httpClient.send(
                    request, HttpResponse.BodyHandlers.ofString()
            );

            if (response.statusCode() != 200) {
                throw new RuntimeException("HTTP " + response.statusCode() + ": " + response.body());
            }

            JsonNode json = objectMapper.readTree(response.body());
            JsonNode choice = json.get("choices").get(0);
            JsonNode message = choice.get("message");

            String content = message.get("content").asText();

            // 解析工具调用
            List<ToolCall> toolCalls = null;
            JsonNode tcNode = message.get("tool_calls");
            if (tcNode != null && tcNode.isArray()) {
                toolCalls = new ArrayList<>();
                for (JsonNode tc : tcNode) {
                    toolCalls.add(new ToolCall(
                            tc.get("id").asText(),
                            new ToolCallFunction(
                                    tc.get("function").get("name").asText(),
                                    tc.get("function").get("arguments").asText()
                            )
                    ));
                }
            }

            TokenUsage usage = parseUsage(json, json.get("choices") != null && json.get("choices").get(0) != null
                    ? json.get("choices").get(0).get("message") : null);

            return new ChatResponse(content, toolCalls, usage);

        } catch (Exception e) {
            throw new RuntimeException("LLM API 调用失败", e);
        }
    }

    /**
     * 粗略估算 token 数量（与 TS 版本保持一致的策略）
     */
    @Override
    public int countTokens(List<Message> messages, String model) {
        int totalChars = 0;
        for (Message msg : messages) {
            if (msg.content() instanceof String s) {
                totalChars += s.length();
            }
        }
        return (int) Math.ceil(totalChars / 3.0); // 每 3 字符约 1 token
    }

    /**
     * OpenAI 兼容协议（Qwen/DeepSeek/GLM 等）均支持 Function Calling。
     *
     * @return 始终返回 true
     */
    @Override
    public boolean supportsFunctionCalling() {
        return true;
    }

    /**
     * 构造 OpenAI 兼容的请求体 JSON。
     * <p>
     * 请求体格式：
     * {
     * "model": "qwen-plus",
     * "messages": [{"role":"user","content":"你好"}],
     * "stream": true,
     * "max_tokens": 4096,
     * "temperature": 0.7,
     * "tools": [...]  // 可选，Function Calling 时使用
     * }
     */
    private String buildRequestBody(List<Message> messages, ChatOptions options) {
        try {
            Map<String, Object> body = new LinkedHashMap<>();
            body.put("model", options.model() != null ? options.model() : this.defaultModel);
            body.put("stream", options.stream());
            body.put("max_tokens", options.maxTokens());
            body.put("temperature", options.temperature());

            // 构建 messages 数组
            List<Map<String, Object>> msgs = new ArrayList<>();
            for (Message msg : messages) {
                Map<String, Object> m = new LinkedHashMap<>();
                m.put("role", msg.role());
                m.put("content", msg.content());
                if (msg.toolCallId() != null) {
                    m.put("tool_call_id", msg.toolCallId());
                }
                if (msg.toolCalls() != null && !msg.toolCalls().isEmpty()) {
                    List<Map<String, Object>> tcs = new ArrayList<>();
                    for (ToolCall tc : msg.toolCalls()) {
                        Map<String, Object> tcMap = new LinkedHashMap<>();
                        tcMap.put("id", tc.id());
                        tcMap.put("type", "function");
                        Map<String, String> func = new LinkedHashMap<>();
                        func.put("name", tc.function().name());
                        func.put("arguments", tc.function().arguments());
                        tcMap.put("function", func);
                        tcs.add(tcMap);
                    }
                    m.put("tool_calls", tcs);
                }
                msgs.add(m);
            }
            body.put("messages", msgs);

            // 要求流式响应在 [DONE] 之前额外返回一块 usage（OpenAI 兼容协议标准字段）。
            // 不设置此项时，deepseek/qwen/glm 等不会在 SSE 末块携带 token 用量，导致上层无法采集 token 统计。
            if (options.stream()) {
                body.put("stream_options", Map.of("include_usage", true));
            }

            // 构建 tools 数组（Function Calling 工具定义）
            if (options.tools() != null && !options.tools().isEmpty()) {
                List<Map<String, Object>> tools = new ArrayList<>();
                for (ToolDefinition td : options.tools()) {
                    Map<String, Object> tool = new LinkedHashMap<>();
                    tool.put("type", "function");
                    tool.put("function", td.function());
                    tools.add(tool);
                }
                body.put("tools", tools);
            }

            return objectMapper.writeValueAsString(body);
        } catch (Exception e) {
            throw new RuntimeException("构建请求体失败", e);
        }
    }

    /**
     * 从 OpenAI 兼容协议的 SSE 末块 / 非流式响应中解析 token 用量。
     *
     * <p>usage 可能出现在两个位置：
     * <ul>
     *   <li>流式：开启 {@code stream_options.include_usage} 后，[DONE] 之前的最后一块
     *       {@code choices[0].delta.usage}（delta 通常仅有 usage 字段）</li>
     *   <li>非流式：{@code choices[0].message.usage}</li>
     * </ul>
     * 兼容两种位置，缺失或为空时返回 null（上层据此跳过 token 统计）。</p>
     *
     * @param chunk          顶层 JSON 节点（流式时为单块，非流式时为完整响应）
     * @param deltaOrMessage 流式的 delta 节点或非流式的 message 节点
     * @return 解析到的 TokenUsage，无用量时为 null
     */
    private TokenUsage parseUsage(JsonNode chunk, JsonNode deltaOrMessage) {
        JsonNode u = (deltaOrMessage != null && deltaOrMessage.has("usage")) ? deltaOrMessage.get("usage")
                : (chunk != null && chunk.has("usage")) ? chunk.get("usage") : null;
        if (u == null || u.isNull()) {
            return null;
        }
        int p = u.has("prompt_tokens") ? u.get("prompt_tokens").asInt() : 0;
        int c = u.has("completion_tokens") ? u.get("completion_tokens").asInt() : 0;
        return new TokenUsage(p, c, p + c);
    }

    // ---- 工厂方法：创建常用服务商的 Provider ----

    /**
     * 获取 Ollama 的 baseURL。
     * 支持 OLLAMA_HOST 环境变量自定义地址，默认 localhost:11434。
     */
    private static String getOllamaBaseURL() {
        String host = System.getenv("OLLAMA_HOST");
        if (host == null || host.isEmpty()) {
            host = "localhost:11434";
        }
        if (!host.startsWith("http")) {
            host = "http://" + host;
        }
        return host.endsWith("/v1") ? host : host + "/v1";
    }

    /**
     * 统一工厂方法，根据 providerName 路由到对应服务商。
     * 如果传入了 customBaseURL，则直接使用构造函数（忽略 providerName）。
     */
    public static OpenAICompatibleProvider create(String providerName, String apiKey, String model, String customBaseURL) {
        if (customBaseURL != null && !customBaseURL.isEmpty()) {
            return new OpenAICompatibleProvider(apiKey, customBaseURL, model != null ? model : "gpt-3.5-turbo");
        }
        switch (providerName != null ? providerName : "deepseek") {
            case "zhipu":
                return zhipu(apiKey, model);
            case "qwen":
                return qwen(apiKey, model);
            case "deepseek":
            default:
                return deepseek(apiKey, model);
        }
    }

    /**
     * 创建通义千问 Provider
     */
    public static OpenAICompatibleProvider qwen(String apiKey, String model) {
        return new OpenAICompatibleProvider(apiKey,
                "https://dashscope.aliyuncs.com/compatible-mode/v1",
                model != null ? model : "qwen-plus");
    }

    /**
     * 创建 DeepSeek Provider
     */
    public static OpenAICompatibleProvider deepseek(String apiKey, String model) {
        return new OpenAICompatibleProvider(apiKey,
                "https://api.deepseek.com/v1",
                model != null ? model : "deepseek-chat");
    }

    /**
     * 创建智谱 GLM Provider
     */
    public static OpenAICompatibleProvider zhipu(String apiKey, String model) {
        return new OpenAICompatibleProvider(apiKey,
                "https://open.bigmodel.cn/api/paas/v4",
                model != null ? model : "glm-4-flash");
    }

    /**
     * 创建 Moonshot (Kimi) Provider
     */
    public static OpenAICompatibleProvider moonshot(String apiKey, String model) {
        return new OpenAICompatibleProvider(apiKey,
                "https://api.moonshot.cn/v1",
                model != null ? model : "moonshot-v1-8k");
    }

    /**
     * 创建 OpenAI Provider
     */
    public static OpenAICompatibleProvider openai(String apiKey, String model) {
        return new OpenAICompatibleProvider(apiKey,
                "https://api.openai.com/v1",
                model != null ? model : "gpt-4o-mini");
    }

    /**
     * 创建 Ollama 本地模型 Provider。
     * <p>
     * Ollama 默认无需 API Key，传入任意非空占位符即可（如 "ollama"）。
     * 模型名使用 Ollama 格式（如 qwen2.5:7b、llama3:8b）。
     * <p>
     * 自定义 Ollama 地址：设置 OLLAMA_HOST 环境变量
     * export OLLAMA_HOST=192.168.1.100:11434
     */
    public static OpenAICompatibleProvider ollama(String model) {
        return new OpenAICompatibleProvider("ollama",
                getOllamaBaseURL(),
                model != null ? model : "qwen2.5:7b");
    }

    /**
     * 创建自定义 Provider（用户指定 baseURL）。
     */
    public static OpenAICompatibleProvider custom(String apiKey, String baseURL, String model) {
        return new OpenAICompatibleProvider(apiKey, baseURL, model);
    }

    /**
     * 列出所有预置 Provider 信息
     */
    public static String[][] listProviders() {
        return new String[][]{
                {"qwen", "通义千问 (Qwen)", "https://dashscope.aliyuncs.com/compatible-mode/v1", "qwen-plus"},
                {"deepseek", "DeepSeek", "https://api.deepseek.com/v1", "deepseek-chat"},
                {"zhipu", "智谱 GLM", "https://open.bigmodel.cn/api/paas/v4", "glm-4-flash"},
                {"moonshot", "Moonshot (Kimi)", "https://api.moonshot.cn/v1", "moonshot-v1-8k"},
                {"openai", "OpenAI", "https://api.openai.com/v1", "gpt-4o-mini"},
                {"ollama", "Ollama (本地)", getOllamaBaseURL(), "qwen2.5:7b"},
        };
    }
}
