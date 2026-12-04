package com.moforge.springai.skill;

import com.fasterxml.jackson.databind.ObjectMapper;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;

/**
 * 技能加载器：把 {@code .json} 或 {@code .md}（frontmatter）文件解析为 {@link SkillDefinition}。
 *
 * @author jizhen
 * @CreateDate: 2026/9/10 00:48
 * @Version: 1.0
 */
public final class SkillLoader {
    /**
     * MAPPER。
     */

    private static final ObjectMapper MAPPER = new ObjectMapper();

    /**
     * Skill Loader。
     */
    private SkillLoader() {
    }

    /**
     * 解析操作。
     *
     * @param file 文件
     * @return SkillDefinition 结果
     * @throws IOException 执行异常
     */

    public static SkillDefinition parse(Path file) throws IOException {
        String text = Files.readString(file);
        return parseString(text, file.getFileName().toString());
    }

    /**
     * 从字符串解析（供 classpath 资源流使用，无需落盘路径）。
     */
    public static SkillDefinition parseString(String text, String fileName) {
        String lower = fileName.toLowerCase();
        if (lower.endsWith(".json")) {
            try {
                return MAPPER.readValue(text, SkillDefinition.class);
            } catch (Exception e) {
                throw new RuntimeException("解析技能 JSON 失败: " + fileName, e);
            }
        }
        return parseMarkdown(text, fileName.replaceAll("\\.md$", ""));
    }

    /**
     * 解析 Markdown 技能：首段 {@code ---} 包裹的 frontmatter（name/description/triggers/tool_name）+ 正文为 instructions。
     */
    private static SkillDefinition parseMarkdown(String text, String fallbackName) {
        SkillDefinition skill = new SkillDefinition();
        skill.setName(fallbackName);
        List<String> lines = text.lines().toList();
        if (!lines.isEmpty() && lines.get(0).trim().equals("---")) {
            int end = -1;
            for (int i = 1; i < lines.size(); i++) {
                if (lines.get(i).trim().equals("---")) {
                    end = i;
                    break;
                }
            }
            if (end > 0) {
                for (int i = 1; i < end; i++) {
                    String l = lines.get(i);
                    int colon = l.indexOf(':');
                    if (colon < 0) {
                        continue;
                    }
                    String key = l.substring(0, colon).trim();
                    String val = l.substring(colon + 1).trim();
                    switch (key) {
                        case "name" -> skill.setName(val);
                        case "description" -> skill.setDescription(val);
                        case "triggers" -> skill.setTriggers(splitCsv(val));
                        case "tool_name" -> skill.setToolName(val);
                    }
                }
                skill.setInstructions(String.join("\n", lines.subList(end + 1, lines.size())).trim());
                return skill;
            }
        }
        // 无 frontmatter：整篇作为指令
        skill.setInstructions(text.trim());
        return skill;
    }

    /**
     * 执行 splitCsv 操作。
     *
     * @param s s
     * @return List<String> 结果
     */

    private static List<String> splitCsv(String s) {
        List<String> out = new ArrayList<>();
        for (String part : s.split(",")) {
            if (!part.trim().isEmpty()) {
                out.add(part.trim());
            }
        }
        return out;
    }
}
