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
                    "查看 Git 提交历史记录",
                    Map.of(
                        "type", "object",
                        "properties", Map.of(
                            "count", Map.of("type", "number", "description", "显示的提交数量（默认 10）"),
                            "file", Map.of("type", "string", "description", "只查看指定文件的提交历史")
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

    public static List<Tool> createAll() {
        return List.of(gitStatus(), gitDiff(), gitLog());
    }
}
