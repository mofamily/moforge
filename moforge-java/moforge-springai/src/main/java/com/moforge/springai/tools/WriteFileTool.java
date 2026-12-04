package com.moforge.springai.tools;

import com.fasterxml.jackson.databind.JsonNode;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;

/**
 * 写入文件工具：向工作区内某路径写入文件内容（会覆盖，需规划层确认）。
 *
 * @author jizhen
 * @CreateDate: 2026/9/18 17:43
 * @Version: 1.0
 */
public final class WriteFileTool extends BaseTool {

    /**
     * 构造工具，绑定工作区根目录。
     */
    public WriteFileTool(String root) {
        super(root);
    }

    @Override

    /**
     * name。
     *
     * @return 执行结果
     */
    String name() {
        return "write_file";
    }

    @Override

    /**
     * description。
     *
     * @return 执行结果
     */
    String description() {
        return "向工作区内某路径写入文件内容（会覆盖，需规划层确认）。";
    }

    @Override

    /**
     * input Schema。
     *
     * @return 执行结果
     */
    String inputSchema() {
        return "{\"type\":\"object\",\"properties\":{\"path\":{\"type\":\"string\"},\"content\":{\"type\":\"string\"}},\"required\":[\"path\",\"content\"]}";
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
        Path p = PathGuard.resolveWithinRoot(root, str(args, "path", ""));
        Files.createDirectories(p.getParent());
        Files.writeString(p, str(args, "content", ""), StandardCharsets.UTF_8);
        return "已写入 " + p + " (" + str(args, "content", "").length() + " 字符)";
    }
}
