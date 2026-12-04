package com.moforge.core.planning;

import java.util.List;

/**
 * 任务意图 -- LLM 分析用户输入后生成的结构化意图
 *
 * @author jiZhen
 * @CreateDate: 2026/9/17 13:23
 * @UpdateUser: jiZhen
 * @UpdateDate: 2026/9/17 13:23
 * @UpdateRemark:
 * @Version: 1.0
 */
public class TaskIntent {
    /**
     * 任务目标：一句话概括用户想要完成的事。
     */
    private String goal;
    /**
     * 任务范围：涉及的文件、操作类型与风险等级（见 {@link Scope}）。
     */
    private Scope scope;
    /**
     * 约束条件：用户明确提出的限制（如「不能改公共 API」）。
     */
    private List<String> constraints;
    /**
     * 缺失信息：完成该任务还需但用户未提供的上下文。
     */
    private List<String> missingInfo;
    /**
     * 涉及文件：本次任务可能读写或检索的文件路径列表。
     */
    private List<String> files;
    /**
     * 操作类型：read / write / delete / search / run / install 等。
     */
    private List<String> operations;

    /**
     * Task Intent。
     */
    public TaskIntent() {
    }

    /**
     * Task Intent。
     *
     * @param goal        goal
     * @param scope       scope
     * @param constraints constraints
     * @param missingInfo missing Info
     * @param files       files
     * @param operations  operations
     */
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

    /**
     * get Goal。
     *
     * @return 执行结果
     */
    public String getGoal() {
        return this.goal;
    }

    /**
     * set Goal。
     *
     * @param goal goal
     * @return 无返回值
     */
    public void setGoal(String goal) {
        this.goal = goal;
    }

    /**
     * get Scope。
     *
     * @return 执行结果
     */
    public Scope getScope() {
        return this.scope;
    }

    /**
     * set Scope。
     *
     * @param scope scope
     * @return 无返回值
     */
    public void setScope(Scope scope) {
        this.scope = scope;
    }

    /**
     * get Constraints。
     *
     * @return 执行结果
     */
    public List<String> getConstraints() {
        return this.constraints;
    }

    /**
     * set Constraints。
     *
     * @param constraints constraints
     * @return 无返回值
     */
    public void setConstraints(List<String> constraints) {
        this.constraints = constraints;
    }

    /**
     * get Missing Info。
     *
     * @return 执行结果
     */
    public List<String> getMissingInfo() {
        return this.missingInfo;
    }

    /**
     * set Missing Info。
     *
     * @param missingInfo missing Info
     * @return 无返回值
     */
    public void setMissingInfo(List<String> missingInfo) {
        this.missingInfo = missingInfo;
    }

    /**
     * get Files。
     *
     * @return 执行结果
     */
    public List<String> getFiles() {
        return this.files;
    }

    /**
     * set Files。
     *
     * @param files files
     * @return 无返回值
     */
    public void setFiles(List<String> files) {
        this.files = files;
    }

    /**
     * get Operations。
     *
     * @return 执行结果
     */
    public List<String> getOperations() {
        return this.operations;
    }

    /**
     * set Operations。
     *
     * @param operations operations
     * @return 无返回值
     */
    public void setOperations(List<String> operations) {
        this.operations = operations;
    }

    /**
     * 任务范围 -- 描述任务的影响面与风险，供规划阶段评估拆分与确认策略。
     */
    public static class Scope {
        /**
         * 风险等级：{@code "low"} / {@code "medium"} / {@code "high"}，
         * high 通常对应含删除或系统级操作的任务。
         */
        private String riskLevel;
        /**
         * 预估步骤数：模型对该任务所需步骤数的初步判断。
         */
        private int estimatedSteps;
        /**
         * 领域：任务所属领域（如 "web" / "db"），缺失时为空串。
         */
        private String domain;

        /**
         * Scope。
         *
         * @return 执行结果
         */
        public Scope() {
        }

        /**
         * Scope。
         *
         * @param riskLevel      risk Level
         * @param estimatedSteps estimated Steps
         * @param domain         domain
         * @return 执行结果
         */
        public Scope(String riskLevel, int estimatedSteps, String domain) {
            this.riskLevel = riskLevel;
            this.estimatedSteps = estimatedSteps;
            this.domain = domain;
        }

        /**
         * get Risk Level。
         *
         * @return 执行结果
         */
        public String getRiskLevel() {
            return riskLevel;
        }

        /**
         * set Risk Level。
         *
         * @param riskLevel risk Level
         * @return 无返回值
         */
        public void setRiskLevel(String riskLevel) {
            this.riskLevel = riskLevel;
        }

        /**
         * get Estimated Steps。
         *
         * @return 执行结果
         */
        public int getEstimatedSteps() {
            return estimatedSteps;
        }

        /**
         * set Estimated Steps。
         *
         * @param estimatedSteps estimated Steps
         * @return 无返回值
         */
        public void setEstimatedSteps(int estimatedSteps) {
            this.estimatedSteps = estimatedSteps;
        }

        /**
         * get Domain。
         *
         * @return 执行结果
         */
        public String getDomain() {
            return domain;
        }

        /**
         * set Domain。
         *
         * @param domain domain
         * @return 无返回值
         */
        public void setDomain(String domain) {
            this.domain = domain;
        }
    }
}
