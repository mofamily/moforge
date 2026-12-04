package com.moforge.core.tools;

import com.moforge.core.model.*;

import java.net.URI;
import java.net.URLEncoder;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.List;
import java.util.Map;

/**
 * 网络工具集 — 提供 AI Agent 访问外部网络的能力。
 *
 * <p>工具列表：
 * - web_fetch:  抓取指定 URL 的纯文本内容
 * - web_search: 通过 DuckDuckGo 公开接口检索网页
 * 所有请求均以只读 GET 方式进行，并将返回体截断以避免上下文膨胀。</p>
 *
 * @author jizhen
 * @CreateDate: 2026/9/17 03:55
 * @Version: 1.0
 */
public class WebTools {

    /**
     * 以 GET 方式抓取指定 URL 的文本内容，失败时返回可读的错误信息（不抛异常）。
     * 响应体超过 8000 字符时截断，避免超长网页挤占 LLM 上下文。
     *
     * @param urlStr 目标 URL
     * @return 网页纯文本（截断后），或 "获取失败: ..." 形式的错误说明
     */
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

    /**
     * 创建 web_fetch 工具：抓取指定 URL 的纯文本（最多 8000 字符）。风险 MODERATE，需批准。
     *
     * @return web_fetch 工具实例
     */
    public static Tool webFetch() {

        /**
         * Tool。
         *
         * @return 执行结果
         */
        return new Tool() {
            @Override

            /**
             * definition。
             *
             * @return 执行结果
             */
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

            /**
             * 返回该工具的风险等级，供 HITL 授权门禁判定。
             *
             * @return 执行结果
             */
            @Override
            public RiskLevel riskLevel() {
                return RiskLevel.MODERATE;
            }

            /**
             * 判断执行前是否需要用户显式授权。
             *
             * @return 执行结果
             */
            @Override
            public boolean requiresApproval() {
                return true;
            }

            @Override

            /**
             * 执行该工具的具体逻辑，返回结构化结果。
             *
             * @param String String
             * @param params params
             * @param ctx ctx
             *
             * @return 执行结果
             */
            public ToolResult execute(Map<String, Object> params, ToolContext ctx) {
                String url = (String) params.get("url");
                // 协议白名单：仅允许 http/https，阻止 file://、ftp:// 等可能访问本地或内网的协议
                if (url == null || (!url.startsWith("http://") && !url.startsWith("https://"))) {
                    return new ToolResult(false, "", "只支持 HTTP/HTTPS URL");
                }
                String content = fetchURL(url);
                return new ToolResult(true, content, null);
            }
        };
    }

    /**
     * 创建 web_search 工具：通过 DuckDuckGo HTML 接口检索公开网页并提取摘要。风险 SAFE。
     *
     * @return web_search 工具实例
     */
    public static Tool webSearch() {

        /**
         * Tool。
         *
         * @return 执行结果
         */
        return new Tool() {
            @Override

            /**
             * definition。
             *
             * @return 执行结果
             */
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

            /**
             * 返回该工具的风险等级，供 HITL 授权门禁判定。
             *
             * @return 执行结果
             */
            @Override
            public RiskLevel riskLevel() {
                return RiskLevel.SAFE;
            }

            /**
             * 判断执行前是否需要用户显式授权。
             *
             * @return 执行结果
             */
            @Override
            public boolean requiresApproval() {
                return false;
            }

            @Override

            /**
             * 执行该工具的具体逻辑，返回结构化结果。
             *
             * @param String String
             * @param params params
             * @param ctx ctx
             *
             * @return 执行结果
             */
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

    /**
     * 创建网络工具集（web_fetch + web_search）。
     *
     * @return 工具列表
     */
    public static List<Tool> createAll() {
        return List.of(webFetch(), webSearch());
    }
}
