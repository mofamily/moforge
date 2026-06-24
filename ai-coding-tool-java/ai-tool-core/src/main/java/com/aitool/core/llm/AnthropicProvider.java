package com.aitool.core.llm;

import com.aitool.core.model.*;
import com.fasterxml.jackson.databind.ObjectMapper;

import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.io.StringReader;
import java.net.InetSocketAddress;
import java.net.ProxySelector;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.*;
import java.util.concurrent.Flow;
import java.util.concurrent.SubmissionPublisher;

/**
 * Anthropic Messages API Provider (Claude 系列模型)。
 *
 * Anthropic 使用独立的 Messages API，不同于 OpenAI 兼容协议。
 * 关键差异：
 * - 端点: POST https://api.anthropic.com/v1/messages
 * - 鉴权: x-api-key 头
 * - 版本头: anthropic-version: 2023-06-01
 * - system 提示词是独立字段，不在 messages 数组内
 * - 工具定义使用 input_schema 格式
 */
public class AnthropicProvider implements LLMProvider {

    private static final String API_URL = "https://api.anthropic.com/v1/messages";
    private static final String ANTHROPIC_VERSION = "2023-06-01";

    private final HttpClient httpClient;
    private final ObjectMapper objectMapper;
    private final String apiKey;
    private final String defaultModel;

    public AnthropicProvider(String apiKey, String model) {
        this.apiKey = apiKey;
        this.defaultModel = model != null ? model : "claude-sonnet-4-20250514";
        this.httpClient = buildHttpClient(null);
        this.objectMapper = new ObjectMapper();
    }

    public AnthropicProvider(String apiKey, String model, String proxy) {
        this.apiKey = apiKey;
        this.defaultModel = model != null ? model : "claude-sonnet-4-20250514";
        this.httpClient = buildHttpClient(proxy);
        this.objectMapper = new ObjectMapper();
    }

    private static HttpClient buildHttpClient(String proxy) {
        var builder = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(30));
        String proxyUrl = proxy != null ? proxy
                : System.getenv().getOrDefault("HTTPS_PROXY",
                        System.getenv().getOrDefault("HTTP_PROXY", null));
        if (proxyUrl != null && !proxyUrl.isEmpty()) {
            try {
                URI uri = URI.create(proxyUrl);
                builder.proxy(ProxySelector.of(new InetSocketAddress(uri.getHost(), uri.getPort())));
            } catch (Exception ignored) { }
        }
        return builder.build();
    }

    @Override
    @SuppressWarnings("unchecked")
    public Flow.Publisher<ChatChunk> chat(List<Message> messages, ChatOptions options) {
        SubmissionPublisher<ChatChunk> publisher = new SubmissionPublisher<>();
        Thread thread = new Thread(() -> {
            try {
                String model = options.model() != null ? options.model() : defaultModel;

                // 提取 system prompt 并转换消息格式
                StringBuilder systemPrompt = new StringBuilder();
                List<Map<String, String>> anthropicMessages = new ArrayList<>();
                for (Message m : messages) {
                    String mContent = m.content() instanceof String s ? s : "";
                    if ("system".equals(m.role())) {
                        systemPrompt.append(systemPrompt.isEmpty() ? mContent : "\n" + mContent);
                    } else {
                        String role = "assistant".equals(m.role()) ? "assistant" : "user";
                        if (!anthropicMessages.isEmpty()
                                && anthropicMessages.get(anthropicMessages.size() - 1)
                                        .get("role").equals(role)) {
                            String prev = anthropicMessages.get(anthropicMessages.size() - 1).get("content");
                            anthropicMessages.get(anthropicMessages.size() - 1)
                                    .put("content", prev + "\n" + mContent);
                        } else {
                            Map<String, String> msg = new LinkedHashMap<>();
                            msg.put("role", role);
                            msg.put("content", mContent);
                            anthropicMessages.add(msg);
                        }
                    }
                }

                Map<String, Object> body = new LinkedHashMap<>();
                body.put("model", model);
                body.put("max_tokens", options.maxTokens() > 0 ? options.maxTokens() : 4096);
                body.put("messages", anthropicMessages);
                body.put("stream", true);
                if (!systemPrompt.isEmpty()) body.put("system", systemPrompt.toString().trim());
                if (options.tools() != null && !options.tools().isEmpty()) {
                    List<Map<String, Object>> tools = new ArrayList<>();
                    for (ToolDefinition td : options.tools()) {
                        Map<String, Object> tool = new LinkedHashMap<>();
                        tool.put("name", td.function().name());
                        tool.put("description", td.function().description());
                        tool.put("input_schema", td.function().parameters());
                        tools.add(tool);
                    }
                    body.put("tools", tools);
                }

                String json = objectMapper.writeValueAsString(body);
                HttpRequest request = HttpRequest.newBuilder()
                        .uri(URI.create(API_URL))
                        .header("Content-Type", "application/json")
                        .header("x-api-key", apiKey)
                        .header("anthropic-version", ANTHROPIC_VERSION)
                        .timeout(Duration.ofMinutes(5))
                        .POST(HttpRequest.BodyPublishers.ofString(json))
                        .build();

                HttpResponse<String> response = httpClient.send(request,
                        HttpResponse.BodyHandlers.ofString());

                if (response.statusCode() >= 400) {
                    publisher.submit(new ChatChunk(null, null, "stop"));
                    publisher.close();
                    return;
                }

                BufferedReader reader = new BufferedReader(new StringReader(response.body()));
                String line;
                StringBuilder fullText = new StringBuilder();
                Map<Integer, StringBuilder> toolInputs = new LinkedHashMap<>();
                Map<Integer, String> toolNames = new LinkedHashMap<>();
                Map<Integer, String> toolIds = new LinkedHashMap<>();

                while ((line = reader.readLine()) != null) {
                    if (!line.startsWith("data: ")) continue;
                    String data = line.substring(6);
                    if ("[DONE]".equals(data)) continue;

                    try {
                        Map<String, Object> event = objectMapper.readValue(data, Map.class);
                        String type = (String) event.get("type");

                        if ("content_block_start".equals(type)) {
                            Map<String, Object> block = (Map<String, Object>) event.get("content_block");
                            if ("tool_use".equals(block.get("type"))) {
                                int index = ((Number) event.getOrDefault("index", 0)).intValue();
                                toolIds.put(index, (String) block.get("id"));
                                toolNames.put(index, (String) block.get("name"));
                                toolInputs.put(index, new StringBuilder());
                            }
                        } else if ("content_block_delta".equals(type)) {
                            Map<String, Object> delta = (Map<String, Object>) event.get("delta");
                            if ("text_delta".equals(delta.get("type"))) {
                                String text = (String) delta.get("text");
                                fullText.append(text);
                                publisher.submit(new ChatChunk(text, null, null));
                            } else if ("input_json_delta".equals(delta.get("type"))) {
                                int index = ((Number) event.getOrDefault("index", 0)).intValue();
                                StringBuilder sb = toolInputs.get(index);
                                if (sb != null) sb.append(delta.get("partial_json"));
                            }
                        } else if ("message_stop".equals(type)) {
                            List<ToolCall> toolCalls = new ArrayList<>();
                            for (int i = 0; i < toolNames.size(); i++) {
                                String name = toolNames.get(i);
                                StringBuilder inputSb = toolInputs.get(i);
                                if (name != null && inputSb != null && !inputSb.isEmpty()) {
                                    try {
                                        objectMapper.readValue(inputSb.toString(), Map.class);
                                        toolCalls.add(new ToolCall(
                                                toolIds.getOrDefault(i, ""),
                                                new ToolCallFunction(name, inputSb.toString())));
                                    } catch (Exception ignored) { }
                                }
                            }
                            String content = fullText.toString();
                            if (!toolCalls.isEmpty()) {
                                publisher.submit(new ChatChunk(content, toolCalls, "tool_calls"));
                            } else {
                                publisher.submit(new ChatChunk(content, null, "stop"));
                            }
                        }
                    } catch (Exception ignored) { }
                }
                publisher.close();
            } catch (Exception e) {
                publisher.submit(new ChatChunk(null, null, "stop"));
                publisher.close();
            }
        });
        thread.start();
        return publisher;
    }

    @Override
    public ChatResponse chatSync(List<Message> messages, ChatOptions options) {
        throw new UnsupportedOperationException("Anthropic 暂不支持同步模式");
    }

    @Override
    public boolean supportsFunctionCalling() {
        return true;
    }

    @Override
    public int countTokens(List<Message> messages, String model) {
        int total = 0;
        for (Message m : messages) {
            if (m.content() instanceof String s) {
                total += (int) Math.ceil(s.length() / 3.5);
            }
        }
        return total;
    }
}
