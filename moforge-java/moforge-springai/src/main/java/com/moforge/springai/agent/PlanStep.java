package com.moforge.springai.agent;

import com.moforge.springai.model.Protocol;

/**
 * 内部任务步骤模型（规划期使用），可映射为前端 {@link Protocol.TaskPlanStep}。
 *
 * @author jizhen
 * @CreateDate: 2026/9/10 00:48
 * @Version: 1.0
 */
public class PlanStep {

    /**
     * 步骤唯一 ID（同一次规划内唯一，用于授权与状态回传）。
     */
    public String id;
    /**
     * 步骤标题（前端展示）。
     */
    public String title;
    /**
     * 步骤说明（注入执行提示）。
     */
    public String description;
    /**
     * 复杂度：simple | moderate | complex（前端为字符串枚举）。
     */
    public String complexity;
    /**
     * 嵌套深度（0 为根步骤）。
     */
    public int depth;
    /**
     * 层级路径（如 "0.2"，用于前端树渲染）。
     */
    public String path;
    /**
     * 父步骤 ID（根步骤为空串）。
     */
    public String parentStepId;
    /**
     * 是否需经 HITL 授权门（规划期由 ConfirmationPolicy 标记）。
     */
    public boolean needsApproval;
    /**
     * 执行状态：pending | running | done | failed | skipped | paused（默认 pending）。
     */
    public String status = "pending";
    /**
     * 已重试次数（默认 0）。
     */
    public int retryCount = 0;

    /**
     * Plan Step。
     */
    public PlanStep() {
    }

    /**
     * Plan Step。
     *
     * @param id           id
     * @param title        title
     * @param description  description
     * @param complexity   complexity
     * @param depth        depth
     * @param path         path
     * @param parentStepId parent Step Id
     */
    public PlanStep(String id, String title, String description, String complexity, int depth, String path, String parentStepId) {
        this.id = id;
        this.title = title;
        this.description = description;
        this.complexity = complexity;
        this.depth = depth;
        this.path = path;
        this.parentStepId = parentStepId;
    }

    /**
     * 把内部步骤映射为前端协议步骤，并同步当前运行态字段。
     *
     * @return 协议步骤对象（含 status / retryCount 快照）
     */
    public Protocol.TaskPlanStep toProtocol() {
        Protocol.TaskPlanStep s = new Protocol.TaskPlanStep(this.id, this.title, this.description, this.complexity, this.depth, this.path, this.parentStepId);
        s.status = status;
        s.retryCount = this.retryCount;
        return s;
    }
}
