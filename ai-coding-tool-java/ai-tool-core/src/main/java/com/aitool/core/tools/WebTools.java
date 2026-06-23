package com.aitool.core.tools;

import com.aitool.core.model.*;

import java.io.*;
import java.net.*;
import java.net.http.*;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.*;

public class WebTools {

    private static String fetchURL(String urlStr) {
        try {
            HttpClient client = HttpClient.newBuilder()
                    .connectTimeout(Duration.ofSeconds(10))
                    .followRedirects(HttpClient.Redirect.NORMAL)
                    .build();
            HttpRequest request = HttpRequest.newBuilder()
                    .uri(URI.create(urlStr))
                    .header("User-Agent", "AI-Coding-Tool/0.1")
                    .timeout(Duration.ofSeconds(15))
                    .GET()
                    .build();
            HttpResponse<String> response = client.send(request, HttpResponse.BodyHandlers.ofString());
            String body = response.body();
            if (body.length() > 8000) body = body.substring(0, 8000);
            return body.trim().isEmpty() ? "(empty response)" : body.trim();
        } catch (Exception e) {
            return "获取失败: " + e.getMessage();
        }
    }

    public static Tool webFetch() {
        return new Tool() {
            @Override
            public ToolDefinition definition() {
                return new ToolDefinition(new ToolFunction(
                    "web_fetch",
                    "获取指定 URL 的内容并以纯文本返回（最多 8000 字符）",
                    Map.of(
                        "type", "object",
                        "properties", Map.of(
                            "url", Map.of("type", "string", "description", "要获取的网页 URL")
                        ),
                        "required", List.of("url")
                    )
                ));
            }
            @Override public RiskLevel riskLevel() { return RiskLevel.MODERATE; }
            @Override public boolean requiresApproval() { return true; }
            @Override
            public ToolResult execute(Map<String, Object> params, ToolContext ctx) {
                String url = (String) params.get("url");
                if (url == null || (!url.startsWith("http://") && !url.startsWith("https://"))) {
                    return new ToolResult(false, "", "只支持 HTTP/HTTPS URL");
                }
                String content = fetchURL(url);
                return new ToolResult(true, content, null);
            }
        };
    }

    public static Tool webSearch() {
        return new Tool() {
            @Override
            public ToolDefinition definition() {
                return new ToolDefinition(new ToolFunction(
                    "web_search",
                    "搜索公开网页并返回结果。适用于查找最新资讯、官方文档和技术问题解决方案",
                    Map.of(
                        "type", "object",
                        "properties", Map.of(
                            "query", Map.of("type", "string", "description", "搜索关键词")
                        ),
                        "required", List.of("query")
                    )
                ));
            }
            @Override public RiskLevel riskLevel() { return RiskLevel.SAFE; }
            @Override public boolean requiresApproval() { return false; }
            @Override
            public ToolResult execute(Map<String, Object> params, ToolContext ctx) {
                String query = (String) params.get("query");
                try {
                    String encoded = URLEncoder.encode(query, StandardCharsets.UTF_8);
                    String content = fetchURL("https://html.duckduckgo.com/html/?q=" + encoded);
                    String[] lines = content.split("\n");
                    StringBuilder summary = new StringBuilder();
                    for (String line : lines) {
                        if (line.contains("result__snippet") || line.contains("result__url")) {
                            String cleaned = line.replaceAll("<[^>]+>", "").trim();
                            if (!cleaned.isEmpty()) {
                                summary.append(cleaned).append("\n");
                            }
                        }
                    }
                    String result = summary.toString().trim();
                    if (result.isEmpty()) result = "(no results)";
                    return new ToolResult(true, result, null);
                } catch (Exception e) {
                    return new ToolResult(false, "", "搜索失败: " + e.getMessage());
                }
            }
        };
    }

    public static List<Tool> createAll() {
        return List.of(webFetch(), webSearch());
    }
}
