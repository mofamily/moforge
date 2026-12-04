package com.moforge.core.planning;

import java.util.List;

/**
 * 计划步骤 -- 执行计划中的一个原子步骤。
 *
 * <p>描述「做什么」「期望结果」「安全等级」及依赖关系，并由执行器据此判断是否
 * 需要暂停等待用户确认（{@code requiresConfirm}）。</p>
 *
 * @author jizhen
 * @CreateDate: 2026/9/17 03:55
 * @Version: 1.0
 */
public class PlanStep {
    /**
     * 步骤唯一标识。
     */
    private String id;
    /**
     * 步骤序号（从 1 开始），用于展示与依赖引用。
     */
    private int index;
    /**
     * 步骤描述（中文），说明要执行的具体动作。
     */
    private String description;
    /**
     * 期望结果：步骤成功后应达到的状态，用于执行校验。
     */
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
    /**
     * 依赖的步骤 ID 列表（可为空），前置步骤完成前本步骤不应执行。
     */
    private List<String> dependencies;
    /**
     * 执行状态：{@code "pending"}（待执行）/ {@code "running"}（进行中）/
     * {@code "done"}（已完成）/ {@code "failed"}（失败）等。
     */
    private String status;
    /**
     * 是否需要用户确认后才能执行——危险动作标记后由执行器拦截。
     */
    private boolean requiresConfirm;
    /**
     * 需确认的原因说明，解释为何该步骤被标记为需确认。
     */
    private String confirmReason;

    /**
     * Plan Step。
     */
    public PlanStep() {
    }

    /**
     * 全参构造器（缺省状态为 pending）。
     *
     * @param id              步骤唯一标识
     * @param index           步骤序号
     * @param description     步骤描述
     * @param expectedOutcome 期望结果
     * @param safety          安全等级（safe/risky/dangerous）
     * @param complexity      复杂度档位（simple/moderate/complex）
     * @param dependencies    依赖的步骤 ID 列表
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

    /**
     * get Id。
     *
     * @return 执行结果
     */
    public String getId() {
        return this.id;
    }

    /**
     * set Id。
     *
     * @param id id
     * @return 无返回值
     */
    public void setId(String id) {
        this.id = id;
    }

    /**
     * get Index。
     *
     * @return 执行结果
     */
    public int getIndex() {
        return this.index;
    }

    /**
     * set Index。
     *
     * @param index index
     * @return 无返回值
     */
    public void setIndex(int index) {
        this.index = index;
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
     * get Expected Outcome。
     *
     * @return 执行结果
     */
    public String getExpectedOutcome() {
        return this.expectedOutcome;
    }

    /**
     * set Expected Outcome。
     *
     * @param expectedOutcome expected Outcome
     * @return 无返回值
     */
    public void setExpectedOutcome(String expectedOutcome) {
        this.expectedOutcome = expectedOutcome;
    }

    /**
     * get Safety。
     *
     * @return 执行结果
     */
    public String getSafety() {
        return this.safety;
    }

    /**
     * set Safety。
     *
     * @param safety safety
     * @return 无返回值
     */
    public void setSafety(String safety) {
        this.safety = safety;
    }

    /**
     * get Complexity。
     *
     * @return 执行结果
     */
    public String getComplexity() {
        return this.complexity;
    }

    /**
     * set Complexity。
     *
     * @param complexity complexity
     * @return 无返回值
     */
    public void setComplexity(String complexity) {
        this.complexity = complexity;
    }

    /**
     * get Dependencies。
     *
     * @return 执行结果
     */
    public List<String> getDependencies() {
        return this.dependencies;
    }

    /**
     * set Dependencies。
     *
     * @param dependencies dependencies
     * @return 无返回值
     */
    public void setDependencies(List<String> dependencies) {
        this.dependencies = dependencies;
    }

    /**
     * get Status。
     *
     * @return 执行结果
     */
    public String getStatus() {
        return this.status;
    }

    /**
     * set Status。
     *
     * @param status status
     * @return 无返回值
     */
    public void setStatus(String status) {
        this.status = status;
    }

    /**
     * is Requires Confirm。
     *
     * @return 执行结果
     */
    public boolean isRequiresConfirm() {
        return this.requiresConfirm;
    }

    /**
     * set Requires Confirm。
     *
     * @param requiresConfirm requires Confirm
     * @return 无返回值
     */
    public void setRequiresConfirm(boolean requiresConfirm) {
        this.requiresConfirm = requiresConfirm;
    }

    /**
     * get Confirm Reason。
     *
     * @return 执行结果
     */
    public String getConfirmReason() {
        return this.confirmReason;
    }

    /**
     * set Confirm Reason。
     *
     * @param confirmReason confirm Reason
     * @return 无返回值
     */
    public void setConfirmReason(String confirmReason) {
        this.confirmReason = confirmReason;
    }
}
