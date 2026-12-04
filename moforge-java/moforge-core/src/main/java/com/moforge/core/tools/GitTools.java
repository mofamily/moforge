package com.moforge.core.tools;

import com.moforge.core.model.*;

import java.io.BufferedReader;
import java.io.File;
import java.io.InputStreamReader;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Map;
import java.util.concurrent.TimeUnit;

/**
 * Git 基础工具集 — 封装常用只读与提交类 Git 操作，供 AI Agent 驱动版本控制。
 *
 * <p>工具列表：
 * - git_status:  查看工作区状态（只读）
 * - git_diff:    查看未暂存/已暂存差异（只读）
 * - git_log:     查看提交历史（只读）
 * - git_commit:  暂存并提交（会改变仓库状态，需批准）
 * 所有命令通过 {@code git} 子进程执行，统一 30 秒超时。</p>
 *
 * @author jizhen
 * @CreateDate: 2026/9/17 03:55
 * @Version: 1.0
 */
public class GitTools {

    /**
     * 在指定工作目录中以子进程执行 git 命令，返回合并后的标准/错误输出文本。
     * 命令 30 秒未结束则强制销毁进程；任何异常都被吞掉并返回可读的错误字符串（不向上抛）。
     *
     * @param workspacePath 仓库根目录（作为进程工作目录）
     * @param args          git 参数（如 "status", "--short"）
     * @return 命令输出文本，或 "Git 命令超时"/"Git 命令失败: ..." 形式的说明
     */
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

    /**
     * 创建 git_status 工具：以 {@code git status --short} 查看工作区改动概览。风险 SAFE。
     *
     * @return git_status 工具实例
     */
    public static Tool gitStatus() {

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
                        "git_status",
                        "查看 Git 仓库的当前状态（修改、暂存、未跟踪文件等）",
                        Map.of("type", "object", "properties", Map.of(), "required", List.of())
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
                String output = runGit(ctx.workspacePath(), "status", "--short");
                return new ToolResult(true, output, null);
            }
        };
    }

    /**
     * 创建 git_diff 工具：查看未暂存或已暂存（staged）的统一差异。风险 SAFE。
     *
     * @return git_diff 工具实例
     */
    public static Tool gitDiff() {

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
                List<String> args = new ArrayList<>(List.of("diff"));
                if (Boolean.TRUE.equals(params.get("staged"))) args.add("--staged");
                Object fileObj = params.get("file");
                if (fileObj instanceof String file && !file.isEmpty()) {
                    args.add("--");
                    args.add(file);
                }
                String output = runGit(ctx.workspacePath(), args.toArray(new String[0]));
                // 差异过长时截断到 5000 字符，避免大 diff 挤占 LLM 上下文
                if (output.length() > 5000) output = output.substring(0, 5000) + "\n...(truncated)";
                return new ToolResult(true, output, null);
            }
        };
    }

    /**
     * 创建 git_log 工具：以 {@code --oneline --decorate} 查看最近若干次提交。风险 SAFE。
     *
     * @return git_log 工具实例
     */
    public static Tool gitLog() {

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
                int count = Math.min(
                        params.get("count") instanceof Number n ? n.intValue() : 10,
                        50
                );
                List<String> args = new ArrayList<>(List.of("log", "-" + count, "--oneline", "--decorate"));
                Object fileObj = params.get("file");
                if (fileObj instanceof String file && !file.isEmpty()) {
                    args.add("--");
                    args.add(file);
                }
                String output = runGit(ctx.workspacePath(), args.toArray(new String[0]));
                return new ToolResult(true, output, null);
            }
        };
    }

    /**
     * 创建 git_commit 工具：先暂存变更再提交。未指定 files 时对全部改动执行 {@code git add -A}。
     * 会改变仓库历史，风险 DANGEROUS，需用户批准。
     *
     * @return git_commit 工具实例
     */
    public static Tool gitCommit() {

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
            @SuppressWarnings("unchecked")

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
                    // 未指定具体文件时暂存全部改动（git add -A），由提交工具统一决定范围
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

    /**
     * 创建 Git 基础工具集（status / diff / log / commit）。
     *
     * @return 工具列表
     */
    public static List<Tool> createAll() {
        return List.of(gitStatus(), gitDiff(), gitLog(), gitCommit());
    }
}
