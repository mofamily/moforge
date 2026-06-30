package com.aitool.core.tools;

import com.aitool.core.model.*;

import java.io.*;
import java.nio.file.*;
import java.util.*;
import java.util.concurrent.TimeUnit;

public class GitExtendedTools {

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

    public static List<Tool> createAll() {
        return List.of(gitBranch(), gitPush());
    }

    // ================================================================
    // git_branch
    // ================================================================
    public static Tool gitBranch() {
        return new Tool() {
            @Override public ToolDefinition definition() {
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
            @Override public RiskLevel riskLevel() { return RiskLevel.MODERATE; }
            @Override public boolean requiresApproval() { return true; }

            @Override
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
    public static Tool gitPush() {
        return new Tool() {
            @Override public ToolDefinition definition() {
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
            @Override public RiskLevel riskLevel() { return RiskLevel.DANGEROUS; }
            @Override public boolean requiresApproval() { return true; }

            @Override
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
