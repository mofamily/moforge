package com.moforge.springai.skill;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;

import java.util.ArrayList;
import java.util.List;

/**
 * 技能定义：agent 执行时可用的「能力包」。
 * <p>对应需求「agent 启动的时候自己载入相关的技能」。技能可由触发词按需装配（渐进式披露），
 * 也可在系统提示中常驻。支持 {@code .json} 与 {@code .md}（frontmatter）两种格式。</p>
 *
 * @author jizhen
 * @CreateDate: 2026/9/10 00:48
 * @Version: 1.0
 */

@JsonIgnoreProperties(ignoreUnknown = true)
public class SkillDefinition {
    /**
     * 名称。
     */

    private String name = "";
    /**
     * 技能的自然语言描述（用于匹配用户意图与展示）
     */
    private String description = "";
    /**
     * 技能的具体指令 / 上下文（注入 agent 系统提示）。
     */
    private String instructions = "";
    /**
     * 触发词；意图命中其一即视为「相关技能」按需装配。
     */
    private List<String> triggers = new ArrayList<>();
    /**
     * 可选：该技能对应的工具名（如 run_command），用于与工具门联动。
     */
    private String toolName = "";

    /**
     * Skill Definition。
     */
    public SkillDefinition() {
    }

    /**
     * Skill Definition。
     *
     * @param name         name
     * @param description  description
     * @param instructions instructions
     * @param triggers     triggers
     * @param toolName     tool Name
     */
    public SkillDefinition(String name, String description, String instructions, List<String> triggers, String toolName) {
        this.name = name;
        this.description = description;
        this.instructions = instructions;
        this.triggers = triggers;
        this.toolName = toolName;
    }

    /**
     * get Name。
     *
     * @return 执行结果
     */
    public String getName() {
        return this.name;
    }

    /**
     * set Name。
     *
     * @param name name
     * @return 无返回值
     */
    public void setName(String name) {
        this.name = name;
    }

    /**
     * get Description。
     *
     * @return 执行结果
     */
    public String getDescription() {
        return this.description;
    }

    /**
     * set Description。
     *
     * @param description description
     * @return 无返回值
     */
    public void setDescription(String description) {
        this.description = description;
    }

    /**
     * get Instructions。
     *
     * @return 执行结果
     */
    public String getInstructions() {
        return this.instructions;
    }

    /**
     * set Instructions。
     *
     * @param instructions instructions
     * @return 无返回值
     */
    public void setInstructions(String instructions) {
        this.instructions = instructions;
    }

    /**
     * get Triggers。
     *
     * @return 执行结果
     */
    public List<String> getTriggers() {
        return this.triggers;
    }

    /**
     * set Triggers。
     *
     * @param triggers triggers
     * @return 无返回值
     */
    public void setTriggers(List<String> triggers) {
        this.triggers = triggers;
    }

    /**
     * get Tool Name。
     *
     * @return 执行结果
     */
    public String getToolName() {
        return this.toolName;
    }

    /**
     * set Tool Name。
     *
     * @param toolName tool Name
     * @return 无返回值
     */
    public void setToolName(String toolName) {
        this.toolName = toolName;
    }

    /**
     * 判断该技能是否匹配给定意图（任一触发词出现即命中）。
     */
    public boolean matches(String intent) {
        if (triggers == null || triggers.isEmpty() || intent == null) {
            return false;
        }
        String lower = intent.toLowerCase();
        return triggers.stream().anyMatch(t -> !t.isBlank() && lower.contains(t.toLowerCase()));
    }
}
