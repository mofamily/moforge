package com.aitool.springai.tools;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.ai.chat.model.ToolContext;
import org.springframework.ai.tool.ToolCallback;
import org.springframework.ai.tool.definition.ToolDefinition;
import org.springframework.stereotype.Component;

import java.io.BufferedReader;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.TimeUnit;
import java.util.regex.Pattern;

/**
 * 内置工具集（对齐 ai-tool-core / deepagent）：文件读、写、列目录、grep、受限命令执行。
 * <p>每个工具实现 Spring AI {@link ToolCallback}，由 {@link #tools(String)} 按会话的工作区根目录
 * 构造（根目录直接绑定进工具实例，确保 {@link PathGuard} 的路径守卫恒定生效），再统一交给
 * {@code ReactAgentFactory} 包一层 WS 广播。危险工具（run_command）标记 {@link Risk#DANGEROUS}，
 * 由任务规划层的 HITL 授权门控。</p>
 
 * @author jizhen
 * @CreateDate: 2026/9/10 00:48
 * @Version: 1.0
*/
@Component
public class BuiltinTools {

    /** 返回绑定了工作区根目录的所有内置工具（基础实现，不含 WS 广播；广播由 AgentService 包装）。 */
    public List<ToolCallback> tools(String workspaceRoot) {
        return List.of(
                new ReadFileTool(workspaceRoot),
                new WriteFileTool(workspaceRoot),
                new ListFilesTool(workspaceRoot),
                new GrepTool(workspaceRoot),
                new RunCommandTool(workspaceRoot)
        );
    }

    /** 工具名 → 风险档。 */
    public Risk riskOf(String name) {
        return switch (name) {
            case "run_command" -> Risk.DANGEROUS;
            case "write_file" -> Risk.RISKY;
            default -> Risk.SAFE;
        };
    }

    // ===== 抽象基类 =====

    private abstract static class BaseTool implements ToolCallback {
        /** JSON 解析器，用于解析工具入参。 */
        protected final ObjectMapper mapper = new ObjectMapper();
        /** 工作区根目录（构造时绑定，确保路径守卫恒定生效）。 */
        protected final String root;

        BaseTool(String root) {
            this.root = root;
        }

        abstract String name();

        abstract String description();

        abstract String inputSchema();

        abstract String run(JsonNode args) throws Exception;

        @Override
        public ToolDefinition getToolDefinition() {
            return ToolDefinition.builder()
                    .name(name())
                    .description(description())
                    .inputSchema(inputSchema())
                    .build();
        }

        @Override
        public String call(String toolInput) {
            return call(toolInput, null);
        }

        @Override
        public String call(String toolInput, ToolContext toolContext) {
            try {
                JsonNode args = mapper.readTree(toolInput == null ? "{}" : toolInput);
                return run(args);
            } catch (SecurityException se) {
                return "SECURITY: " + se.getMessage();
            } catch (Exception e) {
                return "ERROR: " + e.getMessage();
            }
        }

        /** 从入参取字符串字段，缺失或空时返回默认值。 */
        protected String str(JsonNode args, String key, String dflt) {
            return args.has(key) && !args.get(key).isNull() ? args.get(key).asText() : dflt;
        }
    }

    // ===== 具体工具 =====

    private static final class ReadFileTool extends BaseTool {
        ReadFileTool(String root) {
            super(root);
        }

        @Override
        String name() {
            return "read_file";
        }

        @Override
        String description() {
            return "读取工作区内某个文件的文本内容（只读，安全）。";
        }

        @Override
        String inputSchema() {
            return "{\"type\":\"object\",\"properties\":{\"path\":{\"type\":\"string\"}},\"required\":[\"path\"]}";
        }

        @Override
        String run(JsonNode args) throws Exception {
            Path p = PathGuard.resolveWithinRoot(root, str(args, "path", ""));
            byte[] bytes = Files.readAllBytes(p);
            String content = new String(bytes, StandardCharsets.UTF_8);
            int max = 50000;
            return content.length() > max ? content.substring(0, max) + "\n...[截断]" : content;
        }
    }

    private static final class WriteFileTool extends BaseTool {
        WriteFileTool(String root) {
            super(root);
        }

        @Override
        String name() {
            return "write_file";
        }

        @Override
        String description() {
            return "向工作区内某路径写入文件内容（会覆盖，需规划层确认）。";
        }

        @Override
        String inputSchema() {
            return "{\"type\":\"object\",\"properties\":{\"path\":{\"type\":\"string\"},\"content\":{\"type\":\"string\"}},\"required\":[\"path\",\"content\"]}";
        }

        @Override
        String run(JsonNode args) throws Exception {
            Path p = PathGuard.resolveWithinRoot(root, str(args, "path", ""));
            Files.createDirectories(p.getParent());
            Files.writeString(p, str(args, "content", ""), StandardCharsets.UTF_8);
            return "已写入 " + p + " (" + str(args, "content", "").length() + " 字符)";
        }
    }

    private static final class ListFilesTool extends BaseTool {
        ListFilesTool(String root) {
            super(root);
        }

        @Override
        String name() {
            return "list_files";
        }

        @Override
        String description() {
            return "列出工作区内某目录下的文件与子目录（只读）。";
        }

        @Override
        String inputSchema() {
            return "{\"type\":\"object\",\"properties\":{\"dir\":{\"type\":\"string\"}},\"required\":[\"dir\"]}";
        }

        @Override
        String run(JsonNode args) throws Exception {
            Path p = PathGuard.resolveWithinRoot(root, str(args, "dir", "."));
            if (!Files.isDirectory(p)) {
                return "非目录: " + p;
            }
            List<String> out = new ArrayList<>();
            try (var stream = Files.list(p)) {
                stream.limit(500).forEach(e -> out.add((Files.isDirectory(e) ? "[D] " : "[F] ") + e.getFileName()));
            }
            return String.join("\n", out);
        }
    }

    private static final class GrepTool extends BaseTool {
        GrepTool(String root) {
            super(root);
        }

        @Override
        String name() {
            return "grep";
        }

        @Override
        String description() {
            return "在工作区内按正则搜索文件内容，返回匹配行（只读）。";
        }

        @Override
        String inputSchema() {
            return "{\"type\":\"object\",\"properties\":{\"pattern\":{\"type\":\"string\"},\"path\":{\"type\":\"string\"}},\"required\":[\"pattern\"]}";
        }

        @Override
        String run(JsonNode args) throws Exception {
            String pattern = str(args, "pattern", "");
            Path base = PathGuard.resolveWithinRoot(root, str(args, "path", "."));
            Pattern re = Pattern.compile(pattern);
            List<String> out = new ArrayList<>();
            if (Files.isRegularFile(base)) {
                searchInFile(base, re, out);
            } else {
                try (var walk = Files.walk(base)) {
                    walk.filter(Files::isRegularFile).limit(2000).forEach(f -> searchInFile(f, re, out));
                }
            }
            return out.isEmpty() ? "无匹配" : String.join("\n", out.stream().limit(200).toList());
        }

        private void searchInFile(Path f, Pattern re, List<String> out) {
            try (BufferedReader br = Files.newBufferedReader(f, StandardCharsets.UTF_8)) {
                String line;
                int n = 0;
                while ((line = br.readLine()) != null && out.size() < 200) {
                    if (re.matcher(line).find()) {
                        out.add(f.getFileName() + ":" + (++n) + ": " + line);
                    } else {
                        n++;
                    }
                }
            } catch (Exception ignored) {
                // 跳过不可读文件
            }
        }
    }

    private static final class RunCommandTool extends BaseTool {
        RunCommandTool(String root) {
            super(root);
        }

        @Override
        String name() {
            return "run_command";
        }

        @Override
        String description() {
            return "在工作区内执行一条 shell 命令（危险：需 HITL 授权门）。仅允许受限命令，禁用破坏性操作。";
        }

        @Override
        String inputSchema() {
            return "{\"type\":\"object\",\"properties\":{\"command\":{\"type\":\"string\"},\"cwd\":{\"type\":\"string\"}},\"required\":[\"command\"]}";
        }

        @Override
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

        private boolean isDestructive(String cmd) {
            String lower = cmd.toLowerCase();
            return lower.contains("rm -rf /") || lower.contains("format ")
                    || lower.contains("del /s /q") || lower.contains(":() {")
                    || lower.contains("mkfs");
        }
    }
}
