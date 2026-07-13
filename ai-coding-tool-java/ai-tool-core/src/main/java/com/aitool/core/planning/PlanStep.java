package com.aitool.core.planning;

import java.util.List;

/**
 * 计划步骤 -- 执行计划中的一个原子步骤。
 *
 * <p>描述「做什么」「期望结果」「安全等级」及依赖关系，并由执行器据此判断是否
 * 需要暂停等待用户确认（{@code requiresConfirm}）。</p>
 */
public class PlanStep {
    /** 步骤唯一标识。 */
    private String id;
    /** 步骤序号（从 1 开始），用于展示与依赖引用。 */
    private int index;
    /** 步骤描述（中文），说明要执行的具体动作。 */
    private String description;
    /** 期望结果：步骤成功后应达到的状态，用于执行校验。 */
    private String expectedOutcome;
    /**
     * 安全等级：
     * <ul>
     *   <li>{@code "safe"} — 只读/搜索等无副作用操作；</li>
     *   <li>{@code "risky"} — 写文件/执行脚本，需谨慎；</li>
     *   <li>{@code "dangerous"} — 删除/系统级操作，通常需用户确认。</li>
     * </ul>
     */
    private String safety;
    /**
     * 复杂度档位：{@code "simple"} / {@code "moderate"} / {@code "complex"}，
     * 决定是否需要进一步拆分子任务。
     */
    private String complexity;
    /** 依赖的步骤 ID 列表（可为空），前置步骤完成前本步骤不应执行。 */
    private List<String> dependencies;
    /**
     * 执行状态：{@code "pending"}（待执行）/ {@code "running"}（进行中）/
     * {@code "done"}（已完成）/ {@code "failed"}（失败）等。
     */
    private String status;
    /** 是否需要用户确认后才能执行——危险动作标记后由执行器拦截。 */
    private boolean requiresConfirm;
    /** 需确认的原因说明，解释为何该步骤被标记为需确认。 */
    private String confirmReason;

    public PlanStep() {}

    /**
     * 全参构造器（缺省状态为 pending）。
     *
     * @param id               步骤唯一标识
     * @param index            步骤序号
     * @param description      步骤描述
     * @param expectedOutcome  期望结果
     * @param safety           安全等级（safe/risky/dangerous）
     * @param complexity       复杂度档位（simple/moderate/complex）
     * @param dependencies     依赖的步骤 ID 列表
     */
    public PlanStep(String id, int index, String description, String expectedOutcome,
                    String safety, String complexity, List<String> dependencies) {
        this.id = id;
        this.index = index;
        this.description = description;
        this.expectedOutcome = expectedOutcome;
        this.safety = safety;
        this.complexity = complexity;
        this.dependencies = dependencies;
        this.status = "pending";
    }

    public String getId() { return id; }
    public void setId(String id) { this.id = id; }
    public int getIndex() { return index; }
    public void setIndex(int index) { this.index = index; }
    public String getDescription() { return description; }
    public void setDescription(String description) { this.description = description; }
    public String getExpectedOutcome() { return expectedOutcome; }
    public void setExpectedOutcome(String expectedOutcome) { this.expectedOutcome = expectedOutcome; }
    public String getSafety() { return safety; }
    public void setSafety(String safety) { this.safety = safety; }
    public String getComplexity() { return complexity; }
    public void setComplexity(String complexity) { this.complexity = complexity; }
    public List<String> getDependencies() { return dependencies; }
    public void setDependencies(List<String> dependencies) { this.dependencies = dependencies; }
    public String getStatus() { return status; }
    public void setStatus(String status) { this.status = status; }
    public boolean isRequiresConfirm() { return requiresConfirm; }
    public void setRequiresConfirm(boolean requiresConfirm) { this.requiresConfirm = requiresConfirm; }
    public String getConfirmReason() { return confirmReason; }
    public void setConfirmReason(String confirmReason) { this.confirmReason = confirmReason; }
}
