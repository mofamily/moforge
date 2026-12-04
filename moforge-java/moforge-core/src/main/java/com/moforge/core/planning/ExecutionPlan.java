package com.moforge.core.planning;

import java.util.List;

/**
 * 执行计划 -- 由 {@link TaskPlanner} 产出、供执行器消费的有序步骤集合。
 *
 * <p>包含一组 {@link PlanStep} 以及全计划维度的汇总信息（总复杂度、预估耗时）。
 * 执行器按步骤顺序推进，并通过字段判断哪些步骤需要用户确认。</p>
 *
 * @author jizhen
 * @CreateDate: 2026/9/17 03:55
 * @Version: 1.0
 */
public class ExecutionPlan {
    /**
     * 计划唯一标识，用于日志追踪与跨会话关联。
     */
    private String id;
    /**
     * 有序的执行步骤列表，应按 index 递增执行。
     */
    private List<PlanStep> steps;
    /**
     * 总复杂度：各步骤复杂度权重之和（simple=3 / moderate=5 / complex=8）。
     */
    private int totalComplexity;
    /**
     * 预估耗时字符串（如 "15s"），仅供展示，不参与执行调度。
     */
    private String estimatedDuration;

    /**
     * Execution Plan。
     */
    public ExecutionPlan() {
    }

    /**
     * 全参构造器。
     *
     * @param id                计划唯一标识
     * @param steps             有序执行步骤列表
     * @param totalComplexity   总复杂度（步骤复杂度权重之和）
     * @param estimatedDuration 预估耗时字符串
     */
    public ExecutionPlan(String id, List<PlanStep> steps, int totalComplexity, String estimatedDuration) {
        this.id = id;
        this.steps = steps;
        this.totalComplexity = totalComplexity;
        this.estimatedDuration = estimatedDuration;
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
     * get Steps。
     *
     * @return 执行结果
     */
    public List<PlanStep> getSteps() {
        return this.steps;
    }

    /**
     * set Steps。
     *
     * @param steps steps
     * @return 无返回值
     */
    public void setSteps(List<PlanStep> steps) {
        this.steps = steps;
    }

    /**
     * get Total Complexity。
     *
     * @return 执行结果
     */
    public int getTotalComplexity() {
        return this.totalComplexity;
    }

    /**
     * set Total Complexity。
     *
     * @param totalComplexity total Complexity
     * @return 无返回值
     */
    public void setTotalComplexity(int totalComplexity) {
        this.totalComplexity = totalComplexity;
    }

    /**
     * get Estimated Duration。
     *
     * @return 执行结果
     */
    public String getEstimatedDuration() {
        return this.estimatedDuration;
    }

    /**
     * set Estimated Duration。
     *
     * @param estimatedDuration estimated Duration
     * @return 无返回值
     */
    public void setEstimatedDuration(String estimatedDuration) {
        this.estimatedDuration = estimatedDuration;
    }
}
