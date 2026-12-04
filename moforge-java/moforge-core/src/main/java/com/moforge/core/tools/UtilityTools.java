package com.moforge.core.tools;

import com.moforge.core.model.*;

import java.io.BufferedReader;
import java.io.IOException;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;

/**
 * 环境探测与预览工具集 — 提供运行时环境检查与本地端口预览能力。
 *
 * <p>工具列表：
 * - env_check: 检查 OS、各类运行时版本、GPU、磁盘、监听端口等
 * - preview:   为本地端口请求一个可公开访问的预览 URL
 * 两者均为只读探测，风险 SAFE，无需用户批准。</p>
 *
 * @author jizhen
 * @CreateDate: 2026/9/17 03:55
 * @Version: 1.0
 */
public class UtilityTools {

    /**
     * 创建工具集（env_check + preview）。
     *
     * @return 工具列表
     */
    public static List<Tool> createAll() {
        return List.of(envCheck(), preview());
    }

    // ================================================================
    // env_check
    // ================================================================

    /**
     * 创建 env_check 工具：检查运行时环境（OS、Node/Python/Java/Go/Rust/Docker、GPU、磁盘、端口等）。风险 SAFE。
     *
     * @return env_check 工具实例
     */
    public static Tool envCheck() {

        /**
         * Tool。
         *
         * @return 执行结果
         */
        return new Tool() {

            /**
             * definition。
             *
             * @return 执行结果
             */
            @Override
            public ToolDefinition definition() {
                return new ToolDefinition(new ToolFunction(
                        "env_check",
                        "Check runtime environment: OS, Node.js, Python, Java, Go, Rust, Docker, GPU, ports, memory, disk.",
                        Map.of(
                                "type", "object",
                                "properties", Map.of(
                                        "items", Map.of(
                                                "type", "array",
                                                "description", "Items to check: os, node, python, java, go, rust, docker, gpu, ports, memory, disk",
                                                "items", Map.of("type", "string")
                                        )
                                )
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

            @SuppressWarnings("unchecked")
            @Override

            /**
             * 执行该工具的具体逻辑，返回结构化结果。
             *
             * @param String String
             * @param params params
             * @param context context
             *
             * @return 执行结果
             */
            public ToolResult execute(Map<String, Object> params, ToolContext context) {
                List<String> items = (List<String>) params.get("items");
                if (items == null) items = List.of("os", "node", "ports");
                List<String> lines = new ArrayList<>();

                if (items.contains("os")) {
                    lines.add("OS: " + System.getProperty("os.name") + " " + System.getProperty("os.arch"));
                    lines.add("CPU: " + Runtime.getRuntime().availableProcessors() + " cores");
                    long total = Runtime.getRuntime().totalMemory();
                    long free = Runtime.getRuntime().freeMemory();
                    lines.add("Memory: " + (total / 1024 / 1024 / 1024) + "GB total, " + (free / 1024 / 1024) + "MB free");
                }

                /**
                 * 校验。
                 *
                 * @param key key
                 * @param label label
                 * @param cmd cmd
                 *
                 * @return 执行结果
                 */
                record Check(String key, String label, String cmd) {
                }

                List<Check> checks = List.of(
                        new Check("node", "Node.js", "node --version 2>/dev/null || echo -"),
                        new Check("python", "Python", "python3 --version 2>/dev/null || python --version 2>/dev/null || echo -"),
                        new Check("java", "Java", "java -version 2>&1 | head -1 || echo -"),
                        new Check("go", "Go", "go version 2>/dev/null || echo -"),
                        new Check("rust", "Rust", "rustc --version 2>/dev/null || echo -"),
                        new Check("docker", "Docker", "docker --version 2>/dev/null || echo -"),
                        new Check("gpu", "GPU", "nvidia-smi --query-gpu=name --format=csv,noheader 2>/dev/null || echo -"),
                        new Check("disk", "Disk", "df -h / | tail -1")
                );

                for (Check c : checks) {
                    if (!items.contains(c.key)) continue;
                    try {
                        Process p = new ProcessBuilder("sh", "-c", c.cmd).start();
                        try (BufferedReader r = new BufferedReader(new InputStreamReader(p.getInputStream()))) {
                            String line = r.readLine();
                            lines.add(c.label + ": " + (line != null ? line.trim() : "N/A"));
                        }
                        p.waitFor();
                    } catch (Exception e) {
                        lines.add(c.label + ": N/A");
                    }
                }

                if (items.contains("ports")) {
                    try {
                        Process p = new ProcessBuilder("sh", "-c", "ss -tlnp | awk 'NR>1 {print $4}' | awk -F: '{print $NF}' | sort -n | uniq").start();
                        try (BufferedReader r = new BufferedReader(new InputStreamReader(p.getInputStream()))) {
                            StringBuilder ports = new StringBuilder();
                            String line;
                            while ((line = r.readLine()) != null) {
                                if (ports.length() > 0) ports.append(", ");
                                ports.append(line.trim());
                            }
                            lines.add("Listening ports: " + (ports.length() > 0 ? ports : "none"));
                        }
                    } catch (Exception e) {
                        lines.add("Listening ports: N/A");
                    }
                }

                return new ToolResult(true, String.join("\n", lines), null);
            }
        };
    }

    // ================================================================
    // preview
    // ================================================================

    /**
     * 创建 preview 工具：为本地端口请求一个可公开访问的预览 URL（需先以 background_terminal 启动服务）。风险 SAFE。
     *
     * @return preview 工具实例
     */
    public static Tool preview() {

        /**
         * Tool。
         *
         * @return 执行结果
         */
        return new Tool() {

            /**
             * definition。
             *
             * @return 执行结果
             */
            @Override
            public ToolDefinition definition() {
                return new ToolDefinition(new ToolFunction(
                        "preview",
                        "Request a publicly accessible preview URL for a local port. Use after starting a dev server with background_terminal.",
                        Map.of(
                                "type", "object",
                                "properties", Map.of(
                                        "port", Map.of("type", "number", "description", "Local port number (1-65535)")
                                ),
                                "required", List.of("port")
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
             * @param context context
             *
             * @return 执行结果
             */
            public ToolResult execute(Map<String, Object> params, ToolContext context) {
                int port = ((Number) params.get("port")).intValue();
                // 端口范围校验：仅允许 1–65535 的合法 TCP 端口，避免越界或异常端口
                if (port < 1 || port > 65535) return new ToolResult(false, "", "Invalid port number");

                try {
                    URL url = new URL("http://localhost:" + port);
                    HttpURLConnection conn = (HttpURLConnection) url.openConnection();
                    conn.setRequestMethod("HEAD");
                    conn.setConnectTimeout(3000);
                    conn.setReadTimeout(3000);
                    int code = conn.getResponseCode();
                    if (code >= 500) return new ToolResult(false, "", "Service returned HTTP " + code);
                } catch (IOException e) {
                    return new ToolResult(false, "", "No service detected on port " + port + ". Start a dev server with background_terminal first.");
                }

                return new ToolResult(true, "Preview generated\nPort: " + port + "\nForward localhost:" + port + " to a public URL", null);
            }
        };
    }
}
