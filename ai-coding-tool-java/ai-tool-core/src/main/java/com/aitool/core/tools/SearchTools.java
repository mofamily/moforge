package com.aitool.core.tools;

import com.aitool.core.model.*;

import java.io.IOException;
import java.nio.file.*;
import java.util.*;
import java.util.regex.Pattern;
import java.util.regex.PatternSyntaxException;
import java.util.stream.Collectors;

/**
 * 代码搜索工具集 -- 提供项目代码搜索能力。
 *
 * 工具列表：
 * - grep:  全文正则搜索
 * - glob:  文件名模式匹配
 */
public class SearchTools {

    public static List<Tool> createAll() {
        return List.of(grep(), glob());
    }

    // ================================================================
    // grep
    // ================================================================
    /**
     * 创建 grep 工具：按正则表达式全文搜索项目文件，返回匹配的文件路径与行号。风险 SAFE。
     *
     * @return grep 工具实例
     */
    public static Tool grep() {
        return new Tool() {
            @Override
            public ToolDefinition definition() {
                return new ToolDefinition(new ToolFunction(
                    "grep",
                    "在项目文件中搜索匹配指定正则表达式的内容。返回匹配的文件路径、行号。",
                    Map.of(
                        "type", "object",
                        "properties", Map.of(
                            "pattern", Map.of("type", "string", "description", "正则表达式搜索模式"),
                            "include", Map.of("type", "string", "description", "文件类型过滤（如 \"*.java\"）"),
                            "path", Map.of("type", "string", "description", "搜索目录，不传则搜索整个项目")
                        ),
                        "required", List.of("pattern")
                    )
                ));
            }

            @Override public RiskLevel riskLevel() { return RiskLevel.SAFE; }
            @Override public boolean requiresApproval() { return false; }

            @Override
            public ToolResult execute(Map<String, Object> params, ToolContext context) {
                String pattern = (String) params.get("pattern");
                String include = (String) params.get("include");
                String searchPath = (String) params.getOrDefault("path", ".");

                try {
                    Pattern regex = Pattern.compile(pattern);
                    final String wsp = context.workspacePath();
                    Path root = Path.of(wsp, searchPath).normalize();
                    List<String> results = new ArrayList<>();
                    Set<String> excludeDirs = Set.of("node_modules", ".git", "dist", "build", "target", ".idea");

                    searchFiles(root, regex, include, excludeDirs, results, 50, wsp);
                    if (results.isEmpty()) {
                        return new ToolResult(true, "未找到匹配 \"" + pattern + "\" 的内容", null);
                    }
                    return new ToolResult(true,
                            "搜索 \"" + pattern + "\": 找到 " + results.size() + " 条匹配\n\n" +
                            String.join("\n", results), null);
                } catch (PatternSyntaxException e) {
                    return new ToolResult(false, "", "正则表达式语法错误: " + e.getMessage());
                }
            }

            private void searchFiles(Path dir, Pattern regex, String include,
                                      Set<String> excludeDirs, List<String> results, int max, String wsp) {
                // 结果数量上限保护：避免超大项目产生海量匹配挤占上下文
                if (results.size() >= max) return;
                try (var stream = Files.list(dir)) {
                    List<Path> entries = stream.collect(Collectors.toList());
                    for (Path entry : entries) {
                        if (results.size() >= max) return;
                        if (Files.isDirectory(entry)) {
                            String name = entry.getFileName().toString();
                            // 跳过依赖目录与隐藏目录（如 node_modules/.git）：非业务代码且体量大，
                            // 既减少噪音也避免搜索性能问题
                            if (!excludeDirs.contains(name) && !name.startsWith(".")) {
                                searchFiles(entry, regex, include, excludeDirs, results, max, wsp);
                            }
                        } else if (Files.isRegularFile(entry)) {
                            // 文件类型过滤：命中 include glob 才继续读取内容
                            if (include != null && !matchGlob(entry.getFileName().toString(), include)) continue;
                            try {
                                List<String> lines = Files.readAllLines(entry);
                                for (int i = 0; i < lines.size() && results.size() < max; i++) {
                                    if (regex.matcher(lines.get(i)).find()) {
                                        String relPath = Path.of(wsp).relativize(entry).toString();
                                        results.add(relPath + ":" + (i + 1) + ": " + lines.get(i).trim());
                                    }
                                }
                            } catch (IOException ignored) {}
                        }
                    }
                } catch (IOException ignored) {}
            }
        };
    }

    // ================================================================
    // glob
    // ================================================================
    public static Tool glob() {
        return new Tool() {
            @Override
            public ToolDefinition definition() {
                return new ToolDefinition(new ToolFunction(
                    "glob",
                    "根据文件名模式搜索文件。支持通配符 * 和 **。" +
                    "例如：\"**/*.java\" 搜索所有 Java 文件。",
                    Map.of(
                        "type", "object",
                        "properties", Map.of(
                            "pattern", Map.of("type", "string", "description", "Glob 文件名模式"),
                            "path", Map.of("type", "string", "description", "搜索根目录")
                        ),
                        "required", List.of("pattern")
                    )
                ));
            }

            @Override public RiskLevel riskLevel() { return RiskLevel.SAFE; }
            @Override public boolean requiresApproval() { return false; }

            @Override
            public ToolResult execute(Map<String, Object> params, ToolContext context) {
                String pattern = (String) params.get("pattern");
                String searchPath = (String) params.getOrDefault("path", ".");

                try {
                    Path root = Path.of(context.workspacePath(), searchPath).normalize();
                    List<String> results = new ArrayList<>();
                    Set<String> excludeDirs = Set.of("node_modules", ".git", "dist", "build", "target");

                    globSearch(root, pattern, excludeDirs, results, 100, context.workspacePath());
                    if (results.isEmpty()) {
                        return new ToolResult(true, "未找到匹配 \"" + pattern + "\" 的文件", null);
                    }
                    return new ToolResult(true,
                            "匹配 \"" + pattern + "\": 找到 " + results.size() + " 个文件\n\n" +
                            String.join("\n", results), null);
                } catch (Exception e) {
                    return new ToolResult(false, "", e.getMessage());
                }
            }

            private void globSearch(Path dir, String pattern, Set<String> excludeDirs,
                                     List<String> results, int max, String workspace) {
                if (results.size() >= max) return;
                try (var stream = Files.list(dir)) {
                    List<Path> entries = stream.collect(Collectors.toList());
                    for (Path entry : entries) {
                        if (results.size() >= max) return;
                        String name = entry.getFileName().toString();
                        if (Files.isDirectory(entry)) {
                            if (!excludeDirs.contains(name) && !name.startsWith(".")) {
                                globSearch(entry, pattern, excludeDirs, results, max, workspace);
                            }
                        } else if (Files.isRegularFile(entry)) {
                            String relPath = Path.of(workspace).relativize(entry).toString();
                            if (matchGlob(relPath, pattern)) {
                                results.add(relPath);
                            }
                        }
                    }
                } catch (IOException ignored) {}
            }
        };
    }

    // ================================================================
    // Glob 模式匹配
    // ================================================================
    /**
     * 将 glob 模式转换为正则后做全串匹配。
     * 转换规则：. 转义、* 变为 .*（匹配任意序列）、? 变为 .（匹配单字符），并以 ^...$ 锚定。
     *
     * @param text 待匹配的文本（通常为相对路径）
     * @param glob glob 模式（如 "**\/*.java"）
     * @return 是否匹配
     */
    private static boolean matchGlob(String text, String glob) {
        String regex = glob
                .replace(".", "\\.")
                .replace("*", ".*")
                .replace("?", ".");
        return Pattern.compile("^" + regex + "$").matcher(text).matches();
    }
}
