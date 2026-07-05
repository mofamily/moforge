package com.aitool.core.planning;

import java.util.List;

/** 计划步骤 */
public class PlanStep {
    private String id;
    private int index;
    private String description;
    private String expectedOutcome;
    private String safety;
    private String complexity;
    private List<String> dependencies;
    private String status;
    private boolean requiresConfirm;
    private String confirmReason;

    public PlanStep() {}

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
