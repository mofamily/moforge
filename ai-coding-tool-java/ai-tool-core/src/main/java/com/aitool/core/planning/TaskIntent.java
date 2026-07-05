package com.aitool.core.planning;

import java.util.List;

/** 任务意图 -- LLM 分析用户输入后生成的结构化意图 */
public class TaskIntent {
    private String goal;
    private Scope scope;
    private List<String> constraints;
    private List<String> missingInfo;
    private List<String> files;
    private List<String> operations;

    public TaskIntent() {}

    public TaskIntent(String goal, Scope scope, List<String> constraints,
                      List<String> missingInfo, List<String> files,
                      List<String> operations) {
        this.goal = goal;
        this.scope = scope;
        this.constraints = constraints;
        this.missingInfo = missingInfo;
        this.files = files;
        this.operations = operations;
    }

    public String getGoal() { return goal; }
    public void setGoal(String goal) { this.goal = goal; }
    public Scope getScope() { return scope; }
    public void setScope(Scope scope) { this.scope = scope; }
    public List<String> getConstraints() { return constraints; }
    public void setConstraints(List<String> constraints) { this.constraints = constraints; }
    public List<String> getMissingInfo() { return missingInfo; }
    public void setMissingInfo(List<String> missingInfo) { this.missingInfo = missingInfo; }
    public List<String> getFiles() { return files; }
    public void setFiles(List<String> files) { this.files = files; }
    public List<String> getOperations() { return operations; }
    public void setOperations(List<String> operations) { this.operations = operations; }

    public static class Scope {
        private String riskLevel;
        private int estimatedSteps;
        private String domain;

        public Scope() {}

        public Scope(String riskLevel, int estimatedSteps, String domain) {
            this.riskLevel = riskLevel;
            this.estimatedSteps = estimatedSteps;
            this.domain = domain;
        }

        public String getRiskLevel() { return riskLevel; }
        public void setRiskLevel(String riskLevel) { this.riskLevel = riskLevel; }
        public int getEstimatedSteps() { return estimatedSteps; }
        public void setEstimatedSteps(int estimatedSteps) { this.estimatedSteps = estimatedSteps; }
        public String getDomain() { return domain; }
        public void setDomain(String domain) { this.domain = domain; }
    }
}
