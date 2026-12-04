package com.moforge.springai.skill;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * 技能注册表：保存已加载的技能，并提供按意图匹配（渐进式披露）。
 *
 * @author jizhen
 * @CreateDate: 2026/9/10 00:48
 * @Version: 1.0
 */
public class SkillRegistry {
    /**
     * skills。
     */

    private final Map<String, SkillDefinition> skills = new LinkedHashMap<>();

    /**
     * 注册操作。
     *
     * @param skill skill
     */

    public void register(SkillDefinition skill) {
        if (skill.getName() != null && !skill.getName().isBlank()) {
            skills.put(skill.getName(), skill);
        }
    }

    /**
     * 执行 all 操作。
     *
     * @return List<SkillDefinition> 结果
     */

    public List<SkillDefinition> all() {
        return new ArrayList<>(skills.values());
    }

    /**
     * 执行 size 操作。
     *
     * @return int 结果
     */

    public int size() {
        return skills.size();
    }

    /**
     * 返回与意图相关的技能（触发词命中），用于按需装配进 agent 上下文。
     */
    public List<SkillDefinition> matchForIntent(String intent) {
        List<SkillDefinition> out = new ArrayList<>();
        for (SkillDefinition s : skills.values()) {
            if (s.matches(intent)) {
                out.add(s);
            }
        }
        return out;
    }

    /**
     * 汇总所有技能，生成可注入系统提示的上下文片段。
     */
    public String toSystemContext() {
        if (skills.isEmpty()) {
            return "";
        }
        StringBuilder sb = new StringBuilder("\n\n# 可用技能（Skills）\n");
        for (SkillDefinition s : skills.values()) {
            sb.append("- ").append(s.getName()).append("：").append(s.getDescription()).append("\n");
        }
        return sb.toString();
    }

    /**
     * 汇总与意图相关的技能指令，用于渐进式披露注入。
     */
    public String toContextForIntent(String intent) {
        List<SkillDefinition> matched = matchForIntent(intent);
        if (matched.isEmpty()) {
            return "";
        }
        StringBuilder sb = new StringBuilder("\n\n# 本次相关技能指令\n");
        for (SkillDefinition s : matched) {
            sb.append("## ").append(s.getName()).append("\n").append(s.getInstructions()).append("\n\n");
        }
        return sb.toString();
    }
}
