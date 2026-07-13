package com.aitool.core.planning;

import java.util.List;

/** 任务意图 -- LLM 分析用户输入后生成的结构化意图 */
public class TaskIntent {
    /** 任务目标：一句话概括用户想要完成的事。 */
    private String goal;
    /** 任务范围：涉及的文件、操作类型与风险等级（见 {@link Scope}）。 */
    private Scope scope;
    /** 约束条件：用户明确提出的限制（如「不能改公共 API」）。 */
    private List<String> constraints;
    /** 缺失信息：完成该任务还需但用户未提供的上下文。 */
    private List<String> missingInfo;
    /** 涉及文件：本次任务可能读写或检索的文件路径列表。 */
    private List<String> files;
    /** 操作类型：read / write / delete / search / run / install 等。 */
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

    /**
     * 任务范围 -- 描述任务的影响面与风险，供规划阶段评估拆分与确认策略。
     */
    public static class Scope {
        /**
         * 风险等级：{@code "low"} / {@code "medium"} / {@code "high"}，
         * high 通常对应含删除或系统级操作的任务。
         */
        private String riskLevel;
        /** 预估步骤数：模型对该任务所需步骤数的初步判断。 */
        private int estimatedSteps;
        /** 领域：任务所属领域（如 "web" / "db"），缺失时为空串。 */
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
