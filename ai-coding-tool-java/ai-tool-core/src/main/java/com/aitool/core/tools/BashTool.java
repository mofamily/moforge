package com.aitool.core.tools;

import com.aitool.core.model.*;

import java.nio.file.Path;
import java.util.*;
import java.util.concurrent.TimeUnit;
import java.util.regex.Pattern;

/**
 * Bash 命令执行工具 -- 允许 AI Agent 执行 Shell 命令。
 *
 * 安全机制：
 * 1. 命令黑名单：检查命令是否包含危险模式
 * 2. 超时控制：默认 120 秒超时
 * 3. 输出截断：超过 50000 字符的自动截断
 */
public class BashTool {

    /** 安全命令白名单（如果非空，则只允许白名单命令，黑名单不生效） */
    private static final List<Pattern> ALLOWED_PATTERNS = List.of();

    /** 危险命令黑名单正则 */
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
     * 创建 bash 工具：在项目目录中以 Shell 执行命令。风险 DANGEROUS，需用户批准。
     *
     * @return bash 工具实例
     */
    public static Tool create() {
        return new Tool() {
            @Override
            public ToolDefinition definition() {
                return new ToolDefinition(new ToolFunction(
                    "bash",
                    "在项目目录中执行 Shell 命令。支持常见的 Linux 命令。禁止执行危险操作。",
                    Map.of(
                        "type", "object",
                        "properties", Map.of(
                            "command", Map.of("type", "string", "description", "要执行的 Shell 命令"),
                            "timeout", Map.of("type", "number", "description", "超时时间（秒），默认 120 秒")
                        ),
                        "required", List.of("command")
                    )
                ));
            }

            @Override public RiskLevel riskLevel() { return RiskLevel.DANGEROUS; }
            @Override public boolean requiresApproval() { return true; }

            @Override
            public ToolResult execute(Map<String, Object> params, ToolContext context) {
                String command = (String) params.get("command");
                int timeout = params.containsKey("timeout")
                        ? ((Number) params.get("timeout")).intValue()
                        : 120;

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
                    StringBuilder output = new StringBuilder();

                    try (var reader = new java.io.BufferedReader(
                            new java.io.InputStreamReader(process.getInputStream()))) {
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
                        return new ToolResult(false, output.toString().trim(),
                                "命令执行超时 (" + timeout + " 秒)");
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
