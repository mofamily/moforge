package com.moforge.springai.tools;

import com.fasterxml.jackson.databind.JsonNode;

import java.io.BufferedReader;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.regex.Pattern;

/**
 * 内容搜索工具：在工作区内按正则搜索文件内容，返回匹配行（只读）。
 *
 * @author jizhen
 * @CreateDate: 2026/9/18 17:43
 * @Version: 1.0
 */
public final class GrepTool extends BaseTool {

    /**
     * 构造工具，绑定工作区根目录。
     */
    public GrepTool(String root) {
        super(root);
    }

    @Override

    /**
     * name。
     *
     * @return 执行结果
     */
    String name() {
        return "grep";
    }

    @Override

    /**
     * description。
     *
     * @return 执行结果
     */
    String description() {
        return "在工作区内按正则搜索文件内容，返回匹配行（只读）。";
    }

    @Override

    /**
     * input Schema。
     *
     * @return 执行结果
     */
    String inputSchema() {
        return "{\"type\":\"object\",\"properties\":{\"pattern\":{\"type\":\"string\"},\"path\":{\"type\":\"string\"}},\"required\":[\"pattern\"]}";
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

    /**
     * 搜索 InFile。
     *
     * @param f   f
     * @param re  re
     * @param out out
     */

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
