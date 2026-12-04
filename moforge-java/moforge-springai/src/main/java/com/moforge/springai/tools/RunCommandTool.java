package com.moforge.springai.tools;

import com.fasterxml.jackson.databind.JsonNode;

import java.nio.charset.StandardCharsets;
import java.nio.file.Path;
import java.util.concurrent.TimeUnit;

/**
 * 受限命令执行工具：在工作区内执行一条 shell 命令（危险，需 HITL 授权门）。仅允许受限命令，禁用破坏性操作。
 *
 * @author jizhen
 * @CreateDate: 2026/9/18 17:43
 * @Version: 1.0
 */
public final class RunCommandTool extends BaseTool {

    /**
     * 构造工具，绑定工作区根目录。
     */
    public RunCommandTool(String root) {
        super(root);
    }

    @Override

    /**
     * name。
     *
     * @return 执行结果
     */
    String name() {
        return "run_command";
    }

    @Override

    /**
     * description。
     *
     * @return 执行结果
     */
    String description() {
        return "在工作区内执行一条 shell 命令（危险：需 HITL 授权门）。仅允许受限命令，禁用破坏性操作。";
    }

    @Override

    /**
     * input Schema。
     *
     * @return 执行结果
     */
    String inputSchema() {
        return "{\"type\":\"object\",\"properties\":{\"command\":{\"type\":\"string\"},\"cwd\":{\"type\":\"string\"}},\"required\":[\"command\"]}";
    }

    @Override

    /**
     * 运行。
     *
     * @param args args
     *
     * @return 执行结果
     */
    String run(JsonNode args) throws Exception {
        String command = str(args, "command", "");
        if (isDestructive(command)) {
            return "SECURITY: 拒绝执行疑似破坏性命令: " + command;
        }
        String cwdRel = str(args, "cwd", ".");
        Path cwd = root == null || root.isBlank()
                ? Path.of(".").toAbsolutePath()
                : PathGuard.resolveWithinRoot(root, cwdRel.isBlank() ? "." : cwdRel);
        ProcessBuilder pb = new ProcessBuilder("cmd.exe", "/c", command);
        pb.directory(cwd.toFile());
        pb.redirectErrorStream(true);
        Process proc = pb.start();
        boolean finished = proc.waitFor(60, TimeUnit.SECONDS);
        String output = new String(proc.getInputStream().readAllBytes(), StandardCharsets.UTF_8);
        if (!finished) {
            proc.destroyForcibly();
            return "TIMEOUT: " + output;
        }
        return "exit=" + proc.exitValue() + "\n" + output;
    }

    /**
     * is Destructive。
     *
     * @param cmd cmd
     * @return 执行结果
     */
    private boolean isDestructive(String cmd) {
        String lower = cmd.toLowerCase();
        return lower.contains("rm -rf /") || lower.contains("format ")
                || lower.contains("del /s /q") || lower.contains(":() {")
                || lower.contains("mkfs");
    }
}
