package com.aitool.core.planning;

/**
 * 执行计划 -- 由 {@link TaskPlanner} 产出、供执行器消费的有序步骤集合。
 *
 * <p>包含一组 {@link PlanStep} 以及全计划维度的汇总信息（总复杂度、预估耗时）。
 * 执行器按步骤顺序推进，并通过字段判断哪些步骤需要用户确认。</p>
 */
public class ExecutionPlan {
    /** 计划唯一标识，用于日志追踪与跨会话关联。 */
    private String id;
    /** 有序的执行步骤列表，应按 index 递增执行。 */
    private java.util.List<PlanStep> steps;
    /** 总复杂度：各步骤复杂度权重之和（simple=3 / moderate=5 / complex=8）。 */
    private int totalComplexity;
    /** 预估耗时字符串（如 "15s"），仅供展示，不参与执行调度。 */
    private String estimatedDuration;

    public ExecutionPlan() {}

    /**
     * 全参构造器。
     *
     * @param id               计划唯一标识
     * @param steps            有序执行步骤列表
     * @param totalComplexity  总复杂度（步骤复杂度权重之和）
     * @param estimatedDuration 预估耗时字符串
     */
    public ExecutionPlan(String id, java.util.List<PlanStep> steps, int totalComplexity, String estimatedDuration) {
        this.id = id;
        this.steps = steps;
        this.totalComplexity = totalComplexity;
        this.estimatedDuration = estimatedDuration;
    }

    public String getId() { return id; }
    public void setId(String id) { this.id = id; }
    public java.util.List<PlanStep> getSteps() { return steps; }
    public void setSteps(java.util.List<PlanStep> steps) { this.steps = steps; }
    public int getTotalComplexity() { return totalComplexity; }
    public void setTotalComplexity(int totalComplexity) { this.totalComplexity = totalComplexity; }
    public String getEstimatedDuration() { return estimatedDuration; }
    public void setEstimatedDuration(String estimatedDuration) { this.estimatedDuration = estimatedDuration; }
}
