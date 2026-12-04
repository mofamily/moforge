package com.moforge.springai.tools;

import com.fasterxml.jackson.databind.JsonNode;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;

/**
 * 读取文件工具：读取工作区内某文件的文本内容（只读，安全）。
 *
 * @author jizhen
 * @CreateDate: 2026/9/18 17:43
 * @Version: 1.0
 */
public final class ReadFileTool extends BaseTool {

    /**
     * 构造工具，绑定工作区根目录。
     */
    public ReadFileTool(String root) {
        super(root);
    }

    @Override

    /**
     * name。
     *
     * @return 执行结果
     */
    String name() {
        return "read_file";
    }

    @Override

    /**
     * description。
     *
     * @return 执行结果
     */
    String description() {
        return "读取工作区内某个文件的文本内容（只读，安全）。";
    }

    @Override

    /**
     * input Schema。
     *
     * @return 执行结果
     */
    String inputSchema() {
        return "{\"type\":\"object\",\"properties\":{\"path\":{\"type\":\"string\"}},\"required\":[\"path\"]}";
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
        byte[] bytes = Files.readAllBytes(p);
        String content = new String(bytes, StandardCharsets.UTF_8);
        int max = 50000;
        return content.length() > max ? content.substring(0, max) + "\n...[截断]" : content;
    }
}
