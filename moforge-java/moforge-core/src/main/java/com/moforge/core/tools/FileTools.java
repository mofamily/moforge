package com.moforge.core.tools;

import com.moforge.core.model.*;

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.stream.Collectors;

/**
 * 文件操作工具集 -- 提供 AI Agent 操作文件的基础能力。
 * <p>
 * 工具列表：
 * - read_file:  读取文件（支持分段）
 * - write_file: 创建/覆盖文件
 * - edit_file:  精确字符串替换
 * - list_files: 列出目录内容
 *
 * @author jizhen
 * @CreateDate: 2026/9/17 03:55
 * @Version: 1.0
 */
public class FileTools {

    /**
     * 创建所有文件工具
     */
    public static List<Tool> createAll() {
        return List.of(readFile(), writeFile(), editFile(), listFiles(), deleteFile());
    }

    // ================================================================
    // read_file
    // ================================================================

    /**
     * 创建 read_file 工具：读取文件内容，支持按行分段（offset/limit）。风险 SAFE，无需批准。
     *
     * @return read_file 工具实例
     */
    public static Tool readFile() {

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
                        "read_file",
                        "读取指定文件的内容。支持分段读取大文件（通过 offset 和 limit 参数）。",
                        Map.of(
                                "type", "object",
                                "properties", Map.of(
                                        "path", Map.of("type", "string", "description", "文件路径（相对于项目根目录）"),
                                        "offset", Map.of("type", "number", "description", "起始行号（从 1 开始）"),
                                        "limit", Map.of("type", "number", "description", "读取的最大行数")
                                ),
                                "required", List.of("path")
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
                String filePath = (String) params.get("path");
                int offset = params.containsKey("offset") ? ((Number) params.get("offset")).intValue() : 0;
                int limit = params.containsKey("limit") ? ((Number) params.get("limit")).intValue() : 2000;

                try {
                    Path absolutePath = resolveSafePath(filePath, context.workspacePath());
                    if (!Files.exists(absolutePath)) {
                        return new ToolResult(false, "", "文件不存在: " + filePath);
                    }
                    if (Files.isDirectory(absolutePath)) {
                        return new ToolResult(false, "", filePath + " 是目录，不是文件");
                    }

                    List<String> lines = Files.readAllLines(absolutePath);
                    int start = Math.max(0, offset);
                    int end = Math.min(lines.size(), start + limit);
                    List<String> selected = lines.subList(start, end);

                    StringBuilder sb = new StringBuilder();
                    sb.append("文件: ").append(filePath)
                            .append(" (共 ").append(lines.size()).append(" 行, 显示 ")
                            .append(start + 1).append("-").append(end).append(" 行)\n\n");
                    for (int i = 0; i < selected.size(); i++) {
                        sb.append(start + i + 1).append(": ").append(selected.get(i)).append("\n");
                    }
                    return new ToolResult(true, sb.toString().trim(), null);
                } catch (Exception e) {
                    return new ToolResult(false, "", e.getMessage());
                }
            }
        };
    }

    // ================================================================
    // write_file
    // ================================================================

    /**
     * 创建 write_file 工具：创建新文件或覆盖写入已有文件（风险 MODERATE，需批准）。
     *
     * @return write_file 工具实例
     */
    public static Tool writeFile() {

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
                        "write_file",
                        "创建新文件或覆盖写入已有文件。注意：会覆盖已有文件的所有内容。",
                        Map.of(
                                "type", "object",
                                "properties", Map.of(
                                        "path", Map.of("type", "string", "description", "文件路径"),
                                        "content", Map.of("type", "string", "description", "要写入的文件内容")
                                ),
                                "required", List.of("path", "content")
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
                String filePath = (String) params.get("path");
                String content = (String) params.get("content");

                try {
                    Path absolutePath = resolveSafePath(filePath, context.workspacePath());
                    Files.createDirectories(absolutePath.getParent());
                    boolean existed = Files.exists(absolutePath);
                    Files.writeString(absolutePath, content);
                    String action = existed ? "已覆盖" : "已创建";
                    return new ToolResult(true, action + "文件: " + filePath + " (" + content.length() + " 字符)", null);
                } catch (Exception e) {
                    return new ToolResult(false, "", e.getMessage());
                }
            }
        };
    }

    // ================================================================
    // edit_file
    // ================================================================

    /**
     * 创建 edit_file 工具：在文件中精确替换首个匹配的字符串（风险 MODERATE，需批准）。
     *
     * @return edit_file 工具实例
     */
    public static Tool editFile() {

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
                        "edit_file",
                        "在文件中精确替换指定字符串。每次替换第一个匹配项。",
                        Map.of(
                                "type", "object",
                                "properties", Map.of(
                                        "path", Map.of("type", "string", "description", "文件路径"),
                                        "oldString", Map.of("type", "string", "description", "要替换的原始字符串"),
                                        "newString", Map.of("type", "string", "description", "替换后的新字符串")
                                ),
                                "required", List.of("path", "oldString", "newString")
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
                String filePath = (String) params.get("path");
                String oldString = (String) params.get("oldString");
                String newString = (String) params.get("newString");

                try {
                    Path absolutePath = resolveSafePath(filePath, context.workspacePath());
                    if (!Files.exists(absolutePath)) {
                        return new ToolResult(false, "", "文件不存在: " + filePath);
                    }

                    String content = Files.readString(absolutePath);
                    if (!content.contains(oldString)) {
                        return new ToolResult(false, "", "在文件中未找到指定的原始字符串");
                    }

                    String newContent = content.replaceFirst(
                            Pattern.quote(oldString),
                            Matcher.quoteReplacement(newString)
                    );
                    Files.writeString(absolutePath, newContent);
                    String ctx = editContext(newContent, newString);
                    return new ToolResult(true, "已编辑文件: " + filePath
                            + "\n变更附近内容（请核实）:\n" + ctx, null);
                } catch (Exception e) {
                    return new ToolResult(false, "", e.getMessage());
                }
            }
        };
    }

    // ================================================================
    // list_files
    // ================================================================

    /**
     * 创建 list_files 工具：列出目录下的文件与子目录（风险 SAFE，无需批准）。
     *
     * @return list_files 工具实例
     */
    public static Tool listFiles() {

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
                        "list_files",
                        "列出指定目录下的文件和子目录。",
                        Map.of(
                                "type", "object",
                                "properties", Map.of(
                                        "path", Map.of("type", "string", "description", "目录路径，不传则列出根目录")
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
             * @param context context
             *
             * @return 执行结果
             */
            public ToolResult execute(Map<String, Object> params, ToolContext context) {
                String dirPath = params.getOrDefault("path", ".").toString();
                try {
                    Path absolutePath = resolveSafePath(dirPath, context.workspacePath());
                    if (!Files.exists(absolutePath)) {
                        return new ToolResult(false, "", "目录不存在: " + dirPath);
                    }

                    List<Path> entries;
                    try (var stream = Files.list(absolutePath)) {
                        entries = stream.sorted().collect(Collectors.toList());
                    }

                    StringBuilder sb = new StringBuilder();
                    sb.append("目录: ").append(dirPath).append(" (").append(entries.size()).append(" 项)\n\n");
                    for (Path entry : entries) {
                        if (Files.isDirectory(entry)) {
                            sb.append(entry.getFileName()).append("/\n");
                        } else {
                            sb.append(entry.getFileName()).append("\n");
                        }
                    }
                    return new ToolResult(true, sb.toString().trim(), null);
                } catch (Exception e) {
                    return new ToolResult(false, "", e.getMessage());
                }
            }
        };
    }

    // ================================================================
    // delete_file
    // ================================================================

    /**
     * 创建 delete_file 工具：删除指定文件，操作不可逆（风险 DANGEROUS，需批准）。
     *
     * @return delete_file 工具实例
     */
    public static Tool deleteFile() {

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
                        "delete_file",
                        "删除指定文件。此操作不可逆，需要用户确认。",
                        Map.of(
                                "type", "object",
                                "properties", Map.of(
                                        "path", Map.of("type", "string", "description", "要删除的文件路径")
                                ),
                                "required", List.of("path")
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
                String filePath = (String) params.get("path");
                if (filePath == null || filePath.isEmpty()) {
                    return new ToolResult(false, "", "缺少 path 参数");
                }
                try {
                    Path absolutePath = resolveSafePath(filePath, context.workspacePath());
                    if (!Files.exists(absolutePath)) {
                        return new ToolResult(false, "", "文件不存在: " + filePath);
                    }
                    Files.delete(absolutePath);
                    return new ToolResult(true, "文件已删除: " + filePath, null);
                } catch (Exception e) {
                    return new ToolResult(false, "", e.getMessage());
                }
            }
        };
    }

    /**
     * 返回 anchor 首次出现位置前后各 3 行的上下文，便于 Agent 核实编辑是否真正生效。
     *
     * @param content 编辑后的完整文件内容
     * @param anchor  新写入的字符串锚点
     * @return 带行号的上下文片段
     */
    private static String editContext(String content, String anchor) {
        String[] lines = content.split("\n", -1);
        int idx = content.indexOf(anchor);
        if (idx < 0) return "(未找到锚点，无法展示上下文)";
        int pos = 0, lineNo = 0;
        for (int i = 0; i < lines.length; i++) {
            if (pos + lines[i].length() >= idx) {
                lineNo = i;
                break;
            }
            pos += lines[i].length() + 1;
        }
        int start = Math.max(0, lineNo - 3);
        int end = Math.min(lines.length, lineNo + 4);
        StringBuilder sb = new StringBuilder();
        for (int i = start; i < end; i++) {
            sb.append(i + 1).append(": ").append(lines[i]).append("\n");
        }
        return sb.toString().trim();
    }

    // ================================================================
    // 路径安全校验
    // ================================================================

    /**
     * 受保护的敏感路径模式。命中任意一个即视为访问凭据类文件（如 .git 配置、.env、.ssh 密钥、
     * AWS/GCP 凭证、service-account 等），无论读/写/删操作一律拒绝，
     * 避免 Agent 意外泄露或破坏用户凭证。
     */
    private static final List<Pattern> PROTECTED_PATTERNS = List.of(
            Pattern.compile("/\\.git/config$"),
            Pattern.compile("/\\.git-credentials$"),
            Pattern.compile("/\\.netrc$"),
            Pattern.compile("/\\.npmrc$"),
            Pattern.compile("/\\.env$"),
            Pattern.compile("/\\.env\\."),
            Pattern.compile("/\\.ssh/"),
            Pattern.compile("/\\.gnupg/"),
            Pattern.compile("/\\.aws/credentials$"),
            Pattern.compile("/\\.aws/config$"),
            Pattern.compile("/\\.kube/config$"),
            Pattern.compile("/\\.docker/config\\.json$"),
            Pattern.compile("/credentials\\.json$"),
            Pattern.compile("/secrets/"),
            Pattern.compile("/\\.secret$"),
            Pattern.compile("/service-account\\.json$")
    );

    /**
     * 将用户提供的相对/绝对路径解析为受信任的绝对路径，并做安全校验后返回。
     *
     * <p>校验顺序：① 归一化后必须位于工作目录内（防路径穿越，如 ../ 逃逸）；
     * ② 不得命中敏感凭据保护模式。任一校验失败抛 SecurityException，
     * 调用方捕获后转为工具错误返回，从而阻断越权访问。</p>
     *
     * @param filePath      用户传入的文件路径（可为相对或绝对）
     * @param workspacePath 项目工作目录（安全边界根）
     * @return 通过校验的绝对路径
     * @throws SecurityException 当路径越界或命中受保护模式时
     */
    static Path resolveSafePath(String filePath, String workspacePath) {
        Path absolute = Path.of(filePath).isAbsolute()
                ? Path.of(filePath).normalize()
                : Path.of(workspacePath, filePath).normalize();

        Path workspace = Path.of(workspacePath).normalize().toAbsolutePath();
        Path resolved = absolute.toAbsolutePath();

        // 边界校验：归一化后的绝对路径必须以工作目录为前缀，否则视为路径穿越攻击
        if (!resolved.startsWith(workspace)) {
            throw new SecurityException("路径越界: \"" + filePath + "\" 不在工作目录内");
        }

        String pathStr = resolved.toString();
        // 敏感路径拦截：匹配 .git/config、.env、.ssh 等凭据文件，禁止任何读写
        for (var pattern : PROTECTED_PATTERNS) {
            if (pattern.matcher(pathStr).find()) {
                throw new SecurityException("受保护路径: \"" + pathStr + "\" — 含敏感凭据，禁止访问");
            }
        }

        return resolved;
    }
}
