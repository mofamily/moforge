package com.moforge.core.tools;

import com.moforge.core.model.*;

import java.io.BufferedReader;
import java.io.File;
import java.io.InputStreamReader;
import java.util.List;
import java.util.Map;
import java.util.concurrent.TimeUnit;

/**
 * Git 扩展工具集 — 分支管理与远程推送等会改变仓库/远端状态的操作。
 *
 * <p>工具列表：
 * - git_branch: 分支的列出/创建/切换（MODERATE，需批准）
 * - git_push:  推送到远端，可选创建合并请求（DANGEROUS，需批准）
 * 命令通过 {@code sh -c "git ..."} 拼接执行，风险较高，故均需用户批准；
 * 调用方（LLM）传入的 name/branch 等参数直接参与命令构造，使用时应确保来源可信。</p>
 *
 * @author jizhen
 * @CreateDate: 2026/9/17 03:55
 * @Version: 1.0
 */
public class GitExtendedTools {

    /**
     * 在指定目录中以 {@code sh -c "git <args>"} 执行 git 命令，返回合并后的输出文本。
     * 进程 15 秒未结束则直接返回已收集的输出（不强制销毁）。任何异常都转为可读错误串。
     *
     * @param cwd  仓库根目录
     * @param args 已拼好的 git 参数（含子命令与参数），直接拼接进 shell
     * @return 命令输出文本，或 "Error: ..." 形式的错误说明
     */
    static String execGit(String cwd, String args) {
        try {
            Process p = new ProcessBuilder("sh", "-c", "git " + args)
                    .directory(new File(cwd))
                    .redirectErrorStream(true)
                    .start();
            StringBuilder sb = new StringBuilder();
            try (BufferedReader r = new BufferedReader(new InputStreamReader(p.getInputStream()))) {
                String line;
                while ((line = r.readLine()) != null) sb.append(line).append("\n");
            }
            p.waitFor(15, TimeUnit.SECONDS);
            return sb.toString().trim();
        } catch (Exception e) {
            return "Error: " + e.getMessage();
        }
    }

    /**
     * 创建 Git 扩展工具集（git_branch + git_push）。
     *
     * @return 工具列表
     */
    public static List<Tool> createAll() {
        return List.of(gitBranch(), gitPush());
    }

    // ================================================================
    // git_branch
    // ================================================================

    /**
     * 创建 git_branch 工具：列出/创建/切换分支。会改变本地分支状态，风险 MODERATE，需批准。
     *
     * @return git_branch 工具实例
     */
    public static Tool gitBranch() {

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
                        "git_branch",
                        "Git branch management. Actions:\n" +
                                "- list: List all branches\n" +
                                "- create: Create a new branch (requires name)\n" +
                                "- switch: Switch to existing branch (requires name)\n" +
                                "- create_and_switch: Create and switch to new branch (requires name)",
                        Map.of(
                                "type", "object",
                                "properties", Map.of(
                                        "action", Map.of("type", "string", "description", "Action: list, create, switch, create_and_switch"),
                                        "name", Map.of("type", "string", "description", "Branch name (required for create/switch/create_and_switch)")
                                ),
                                "required", List.of("action")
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
             * @param context context
             *
             * @return 执行结果
             */
            public ToolResult execute(Map<String, Object> params, ToolContext context) {
                String action = (String) params.get("action");
                String name = (String) params.get("name");
                String cwd = context.workspacePath();

                switch (action) {
                    case "list":
                        return new ToolResult(true, execGit(cwd, "branch -a --sort=-committerdate"), null);
                    case "create":
                        if (name == null) return new ToolResult(false, "", "Branch name required");
                        return new ToolResult(true, execGit(cwd, "branch " + name), null);
                    case "switch":
                        if (name == null) return new ToolResult(false, "", "Branch name required");
                        return new ToolResult(true, execGit(cwd, "checkout " + name), null);
                    case "create_and_switch":
                        if (name == null) return new ToolResult(false, "", "Branch name required");
                        return new ToolResult(true, execGit(cwd, "checkout -b " + name), null);
                    default:
                        return new ToolResult(false, "", "Unknown action: " + action);
                }
            }
        };
    }

    // ================================================================
    // git_push
    // ================================================================

    /**
     * 创建 git_push 工具：推送当前分支到远端，可选地设置上游或创建合并请求。
     * 会影响远端仓库，风险 DANGEROUS，需批准。
     *
     * @return git_push 工具实例
     */
    public static Tool gitPush() {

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
                        "git_push",
                        "Push current branch to remote. Actions:\n" +
                                "- push: Git push\n" +
                                "- push_upstream: First push with upstream set\n" +
                                "- create_mr: Push and attempt to create merge request",
                        Map.of(
                                "type", "object",
                                "properties", Map.of(
                                        "action", Map.of("type", "string", "description", "Action: push, push_upstream, create_mr"),
                                        "remote", Map.of("type", "string", "description", "Remote name, default origin"),
                                        "branch", Map.of("type", "string", "description", "Branch name, default current branch")
                                ),
                                "required", List.of("action")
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
                String action = (String) params.get("action");
                String remote = params.getOrDefault("remote", "origin").toString();
                String branch = (String) params.get("branch");
                String cwd = context.workspacePath();

                if (branch == null) {
                    branch = execGit(cwd, "branch --show-current");
                    if (branch.contains("Error")) return new ToolResult(false, "", branch);
                }

                String r;
                switch (action) {
                    case "push":
                        r = execGit(cwd, "push " + remote + " " + branch);
                        return new ToolResult(!r.contains("fatal"), r, r.contains("fatal") ? r : null);
                    case "push_upstream":
                        r = execGit(cwd, "push -u " + remote + " " + branch);
                        return new ToolResult(!r.contains("fatal"), r, r.contains("fatal") ? r : null);
                    case "create_mr":
                        r = execGit(cwd, "push -u " + remote + " " + branch);
                        if (r.contains("fatal")) return new ToolResult(false, "", r);
                        String lastMsg = execGit(cwd, "log -1 --format=%s");
                        String mrTitle = (lastMsg.length() > 80) ? lastMsg.substring(0, 80) : lastMsg;
                        String mr = execGit(cwd, "push -u " + remote + " " + branch + " -o merge_request.create -o merge_request.title=\"" + mrTitle + "\"");
                        return new ToolResult(true, "Push success. MR: " + mrTitle + "\n" + mr, null);
                    default:
                        return new ToolResult(false, "", "Unknown action: " + action);
                }
            }
        };
    }
}
