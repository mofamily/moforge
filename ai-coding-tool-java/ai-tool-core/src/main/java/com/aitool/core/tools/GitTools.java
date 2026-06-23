package com.aitool.core.tools;

import com.aitool.core.model.*;

import java.io.*;
import java.util.*;
import java.util.concurrent.TimeUnit;

public class GitTools {

    private static String runGit(String workspacePath, String... args) {
        try {
            List<String> command = new ArrayList<>();
            command.add("git");
            command.addAll(Arrays.asList(args));

            ProcessBuilder pb = new ProcessBuilder(command);
            pb.directory(new File(workspacePath));
            pb.redirectErrorStream(true);

            Process process = pb.start();
            StringBuilder output = new StringBuilder();
            try (BufferedReader reader = new BufferedReader(
                    new InputStreamReader(process.getInputStream()))) {
                String line;
                while ((line = reader.readLine()) != null) {
                    output.append(line).append("\n");
                }
            }

            boolean finished = process.waitFor(30, TimeUnit.SECONDS);
            if (!finished) {
                process.destroyForcibly();
                return "Git 命令超时";
            }
            String result = output.toString().trim();
            return result.isEmpty() ? "(no output)" : result;
        } catch (Exception e) {
            return "Git 命令失败: " + e.getMessage();
        }
    }

    public static Tool gitStatus() {
        return new Tool() {
            @Override
            public ToolDefinition definition() {
                return new ToolDefinition(new ToolFunction(
                    "git_status",
                    "查看 Git 仓库的当前状态（修改、暂存、未跟踪文件等）",
                    Map.of("type", "object", "properties", Map.of(), "required", List.of())
                ));
            }
            @Override public RiskLevel riskLevel() { return RiskLevel.SAFE; }
            @Override public boolean requiresApproval() { return false; }
            @Override
            public ToolResult execute(Map<String, Object> params, ToolContext ctx) {
                String output = runGit(ctx.workspacePath(), "status", "--short");
                return new ToolResult(true, output, null);
            }
        };
    }

    public static Tool gitDiff() {
        return new Tool() {
            @Override
            public ToolDefinition definition() {
                return new ToolDefinition(new ToolFunction(
                    "git_diff",
                    "查看 Git 仓库中未暂存的更改（unified diff 格式）",
                    Map.of(
                        "type", "object",
                        "properties", Map.of(
                            "staged", Map.of("type", "boolean", "description", "是否只查看已暂存的更改"),
                            "file", Map.of("type", "string", "description", "只查看指定文件的更改")
                        ),
                        "required", List.of()
                    )
                ));
            }
            @Override public RiskLevel riskLevel() { return RiskLevel.SAFE; }
            @Override public boolean requiresApproval() { return false; }
            @Override
            public ToolResult execute(Map<String, Object> params, ToolContext ctx) {
                List<String> args = new ArrayList<>(List.of("diff"));
                if (Boolean.TRUE.equals(params.get("staged"))) args.add("--staged");
                Object fileObj = params.get("file");
                if (fileObj instanceof String file && !file.isEmpty()) {
                    args.add("--"); args.add(file);
                }
                String output = runGit(ctx.workspacePath(), args.toArray(new String[0]));
                if (output.length() > 5000) output = output.substring(0, 5000) + "\n...(truncated)";
                return new ToolResult(true, output, null);
            }
        };
    }

    public static Tool gitLog() {
        return new Tool() {
            @Override
            public ToolDefinition definition() {
                return new ToolDefinition(new ToolFunction(
                    "git_log",
                    "\u67e5\u770b Git \u63d0\u4ea4\u5386\u53f2\u8bb0\u5f55",
                    Map.of(
                        "type", "object",
                        "properties", Map.of(
                            "count", Map.of("type", "number", "description", "\u663e\u793a\u7684\u63d0\u4ea4\u6570\u91cf\uff08\u9ed8\u8ba4 10\uff09"),
                            "file", Map.of("type", "string", "description", "\u53ea\u67e5\u770b\u6307\u5b9a\u6587\u4ef6\u7684\u63d0\u4ea4\u5386\u53f2")
                        ),
                        "required", List.of()
                    )
                ));
            }
            @Override public RiskLevel riskLevel() { return RiskLevel.SAFE; }
            @Override public boolean requiresApproval() { return false; }
            @Override
            public ToolResult execute(Map<String, Object> params, ToolContext ctx) {
                int count = Math.min(
                    params.get("count") instanceof Number n ? n.intValue() : 10,
                    50
                );
                List<String> args = new ArrayList<>(List.of("log", "-" + count, "--oneline", "--decorate"));
                Object fileObj = params.get("file");
                if (fileObj instanceof String file && !file.isEmpty()) {
                    args.add("--"); args.add(file);
                }
                String output = runGit(ctx.workspacePath(), args.toArray(new String[0]));
                return new ToolResult(true, output, null);
            }
        };
    }

    public static Tool gitCommit() {
        return new Tool() {
            @Override
            public ToolDefinition definition() {
                return new ToolDefinition(new ToolFunction(
                    "git_commit",
                    "\u521b\u5efa Git \u63d0\u4ea4\u3002\u63d0\u4ea4\u524d\u4f1a\u5148\u6267\u884c git add \u6682\u5b58\u53d8\u66f4\u6587\u4ef6\u3002",
                    Map.of(
                        "type", "object",
                        "properties", Map.of(
                            "message", Map.of("type", "string", "description", "\u63d0\u4ea4\u4fe1\u606f"),
                            "files", Map.of(
                                "type", "array",
                                "items", Map.of("type", "string"),
                                "description", "\u8981\u63d0\u4ea4\u7684\u6587\u4ef6\u5217\u8868\uff08\u53ef\u9009\uff09"
                            )
                        ),
                        "required", List.of("message")
                    )
                ));
            }
            @Override public RiskLevel riskLevel() { return RiskLevel.DANGEROUS; }
            @Override public boolean requiresApproval() { return true; }
            @Override
            @SuppressWarnings("unchecked")
            public ToolResult execute(Map<String, Object> params, ToolContext ctx) {
                Object msgObj = params.get("message");
                if (!(msgObj instanceof String message) || message.trim().isEmpty()) {
                    return new ToolResult(false, "", "\u63d0\u4ea4\u4fe1\u606f\u4e0d\u80fd\u4e3a\u7a7a");
                }
                Object filesObj = params.get("files");
                if (filesObj instanceof List<?> files && !files.isEmpty()) {
                    List<String> addArgs = new ArrayList<>(List.of("add", "--"));
                    for (Object f : files) addArgs.add(f.toString());
                    String result = runGit(ctx.workspacePath(), addArgs.toArray(new String[0]));
                    if (result.startsWith("Git \u547d\u4ee4\u5931\u8d25")) {
                        return new ToolResult(false, "", result);
                    }
                } else {
                    String result = runGit(ctx.workspacePath(), "add", "-A");
                    if (result.startsWith("Git \u547d\u4ee4\u5931\u8d25")) {
                        return new ToolResult(false, "", result);
                    }
                }
                String output = runGit(ctx.workspacePath(), "commit", "-m", message);
                boolean success = !output.startsWith("Git \u547d\u4ee4\u5931\u8d25");
                return new ToolResult(success, output, success ? null : output);
            }
        };
    }

    public static List<Tool> createAll() {
        return List.of(gitStatus(), gitDiff(), gitLog(), gitCommit());
    }
}
