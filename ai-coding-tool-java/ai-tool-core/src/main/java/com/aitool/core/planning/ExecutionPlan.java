package com.aitool.core.planning;

/** 执行计划 */
public class ExecutionPlan {
    private String id;
    private java.util.List<PlanStep> steps;
    private int totalComplexity;
    private String estimatedDuration;

    public ExecutionPlan() {}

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
