package com.moforge.core.tools;

import com.moforge.core.model.*;

import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.concurrent.TimeUnit;
import java.util.regex.Pattern;

/**
 * Bash 命令执行工具 -- 允许 AI Agent 执行 Shell 命令。
 * <p>
 * 安全机制：
 * 1. 命令黑名单：检查命令是否包含危险模式
 * 2. 超时控制：默认 120 秒超时
 * 3. 输出截断：超过 50000 字符的自动截断
 *
 * @author jizhen
 * @CreateDate: 2026/9/17 03:55
 * @Version: 1.0
 */
public class BashTool {

    /**
     * 安全命令白名单（如果非空，则只允许白名单命令，黑名单不生效）
     */
    private static final List<Pattern> ALLOWED_PATTERNS = List.of();

    /**
     * 危险命令黑名单正则
     */
    private static final List<Pattern> BLOCKED_PATTERNS = List.of(
            Pattern.compile("rm\\s+-rf\\s+/"),
            Pattern.compile("shutdown"),
            Pattern.compile("reboot"),
            Pattern.compile("mkfs"),
            Pattern.compile("dd\\s+if="),
            Pattern.compile("chmod\\s+777"),
            Pattern.compile(">:\\s*/dev/sda"),
            Pattern.compile("wget.*\\|\\s*sh"),
            Pattern.compile("curl.*\\|\\s*sh"),
            Pattern.compile("ssh\\s+-[LRD]\\s"),
            Pattern.compile("ssh\\s+.*\\s+-[LRD]\\s"),
            Pattern.compile("socat\\s+.*tcp", Pattern.CASE_INSENSITIVE),
            Pattern.compile("ncat\\s+.*--proxy", Pattern.CASE_INSENSITIVE),
            Pattern.compile("frpc\\s"),
            Pattern.compile("frps\\s"),
            Pattern.compile("ngrok\\s"),
            Pattern.compile("cloudflared\\s+tunnel"),
            Pattern.compile("chisel\\s+(server|client)"),
            Pattern.compile("iptables\\s")
    );

    /**
     * 后台模式启动的常驻进程，JVM 关闭时统一清理，避免进程泄漏
     */
    private static final List<Process> BACKGROUND_PROCESSES = new ArrayList<>();

    static {
        Runtime.getRuntime().addShutdownHook(new Thread(() -> {
            synchronized (BACKGROUND_PROCESSES) {
                for (Process p : BACKGROUND_PROCESSES) {
                    try {
                        if (p.isAlive()) p.destroyForcibly();
                    } catch (Exception ignored) {
                    }
                }
                BACKGROUND_PROCESSES.clear();
            }
        }));
    }

    /**
     * 创建 bash 工具：在项目目录中以 Shell 执行命令。风险 DANGEROUS，需用户批准。
     *
     * @return bash 工具实例
     */
    public static Tool create() {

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
                        "bash",
                        "在项目目录中执行 Shell 命令。支持常见的 Linux 命令。禁止执行危险操作。",
                        Map.of(
                                "type", "object",
                                "properties", Map.of(
                                        "command", Map.of("type", "string", "description", "要执行的 Shell 命令"),
                                        "timeout", Map.of("type", "number", "description", "超时时间（秒），默认 120 秒"),
                                        "background", Map.of("type", "boolean", "description", "是否后台运行（用于 dev server 等长期服务）。true 时返回启动输出并保持进程运行，便于后续用 curl/日志核实真实端口与状态")
                                ),
                                "required", List.of("command")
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
                return RiskLevel.DANGEROUS;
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
             * @param context context
             *
             * @return 执行结果
             */
            public ToolResult execute(Map<String, Object> params, ToolContext context) {
                String command = (String) params.get("command");
                int timeout = params.containsKey("timeout")
                        ? ((Number) params.get("timeout")).intValue()
                        : 120;
                boolean background = false;
                Object bg = params.get("background");
                if (bg instanceof Boolean b) background = b;
                else if (bg instanceof String s) background = Boolean.parseBoolean(s);

                // 安全检查：白名单模式 > 黑名单模式
                // 若 ALLOWED_PATTERNS 被配置（非空），则只允许命中白名单的命令，
                // 黑名单不再生效——白名单是更严格的"仅允许"策略，用于高安全场景。
                if (!ALLOWED_PATTERNS.isEmpty()) {
                    boolean allowed = ALLOWED_PATTERNS.stream()
                            .anyMatch(p -> p.matcher(command).find());
                    if (!allowed) {
                        return new ToolResult(false, "",
                                "命令不在安全白名单中。当前仅允许特定命令模式执行。");
                    }
                } else {
                    for (Pattern pattern : BLOCKED_PATTERNS) {
                        if (pattern.matcher(command).find()) {
                            return new ToolResult(false, "",
                                    "命令被安全策略拒绝。匹配到危险模式: " + pattern.pattern());
                        }
                    }
                }

                try {
                    ProcessBuilder pb = new ProcessBuilder("sh", "-c", command);
                    pb.directory(Path.of(context.workspacePath()).toFile());
                    pb.redirectErrorStream(true);

                    Process process = pb.start();

                    // 后台模式：用于 dev server 等长期服务。读取最多 5 秒启动窗口后返回真实启动输出
                    // （含真实端口/URL），进程保持运行，便于后续用 curl/读取日志核实真实结果。
                    if (background) {
                        StringBuilder startup = new StringBuilder();
                        long deadline = System.currentTimeMillis() + 5000;
                        try (var reader = new BufferedReader(
                                new InputStreamReader(process.getInputStream()))) {
                            String line;
                            while (System.currentTimeMillis() < deadline
                                    && (line = reader.readLine()) != null) {
                                if (startup.length() < 50000) startup.append(line).append("\n");
                            }
                        } catch (Exception ignored) { /* 读取窗口超时，忽略 */ }
                        if (process.isAlive()) {
                            synchronized (BACKGROUND_PROCESSES) {
                                BACKGROUND_PROCESSES.add(process);
                            }
                        }
                        String so = startup.toString().trim();
                        if (so.isEmpty()) so = "(启动窗口内无输出，进程仍在运行)";
                        return new ToolResult(true,
                                "已在后台启动（PID=" + process.pid() + "）：\n" + so
                                        + "\n\n提示：进程仍在运行，请用 curl/读取日志/再次 bash 命令核实真实端口与状态，严禁凭记忆报端口。",
                                null);
                    }

                    StringBuilder output = new StringBuilder();
                    try (var reader = new BufferedReader(
                            new InputStreamReader(process.getInputStream()))) {
                        String line;
                        while ((line = reader.readLine()) != null) {
                            // 输出截断：超过 5 万字符不再累加，避免超长日志挤占 LLM 上下文
                            if (output.length() < 50000) {
                                output.append(line).append("\n");
                            }
                        }
                    }

                    boolean finished = process.waitFor(timeout, TimeUnit.SECONDS);
                    if (!finished) {
                        process.destroyForcibly();
                        String captured = output.toString().trim();
                        String msg = "命令执行超时（" + timeout + " 秒），进程已终止。"
                                + "以下为已捕获的真实输出，请以上述真实内容为准（尤其是端口/URL/错误），"
                                + "严禁凭记忆编造：\n" + captured;
                        return new ToolResult(false, captured, msg);
                    }

                    int exitCode = process.exitValue();
                    String out = output.toString().trim();
                    if (out.isEmpty()) out = "(命令执行完成，无输出)";

                    return new ToolResult(exitCode == 0, out, null);
                } catch (Exception e) {
                    return new ToolResult(false, "", "命令执行失败: " + e.getMessage());
                }
            }
        };
    }
}
