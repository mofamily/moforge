package com.moforge.springai.tools;

import com.fasterxml.jackson.databind.JsonNode;

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;

/**
 * 列目录工具：列出工作区内某目录下的文件与子目录（只读）。
 *
 * @author jizhen
 * @CreateDate: 2026/9/18 17:43
 * @Version: 1.0
 */
public final class ListFilesTool extends BaseTool {

    /**
     * 构造工具，绑定工作区根目录。
     */
    public ListFilesTool(String root) {
        super(root);
    }

    @Override

    /**
     * name。
     *
     * @return 执行结果
     */
    String name() {
        return "list_files";
    }

    @Override

    /**
     * description。
     *
     * @return 执行结果
     */
    String description() {
        return "列出工作区内某目录下的文件与子目录（只读）。";
    }

    @Override

    /**
     * input Schema。
     *
     * @return 执行结果
     */
    String inputSchema() {
        return "{\"type\":\"object\",\"properties\":{\"dir\":{\"type\":\"string\"}},\"required\":[\"dir\"]}";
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
