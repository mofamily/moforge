package com.moforge.springai.model;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * WebSocket 协议模型，字段严格对齐前端 {@code packages/web/src/types/ws.ts} 与 Python deepagent
 * （见 docs/python/架构与前端契约.md）。
 * <p>前端只认协议，因此本模块完全复用同一套事件 type 与字段，实现零改动驱动。</p>
 *
 * @author jizhen
 * @CreateDate: 2026/9/10 00:48
 * @Version: 1.0
 */
public final class Protocol {

    /**
     * Protocol。
     */
    private Protocol() {
    }

    /**
     * 服务端下发事件。
     */
    public static class WsEvent {
        public String type;
        public Map<String, Object> data;

        /**
         * Ws Event。
         *
         * @param type   type
         * @param String String
         * @param data   data
         * @return 执行结果
         */
        public WsEvent(String type, Map<String, Object> data) {
            this.type = type;
            this.data = data;
        }

        /**
         * of。
         *
         * @param type   type
         * @param String String
         * @param data   data
         * @return 执行结果
         */
        public static WsEvent of(String type, Map<String, Object> data) {
            return new WsEvent(type, data);
        }
    }

    /**
     * 任务步骤（task_plan / task_step 事件用）。
     */
    public static class TaskPlanStep {
        public String id;
        public String title;
        public String description;
        public String complexity; // simple | moderate | complex（前端是字符串枚举！）
        public int depth;
        public String path;
        public String parentStepId;
        public String status;       // pending | running | done | failed | skipped | paused
        public int retryCount;

        /**
         * Task Plan Step。
         *
         * @return 执行结果
         */
        public TaskPlanStep() {
        }

        /**
         * Task Plan Step。
         *
         * @param id           id
         * @param title        title
         * @param description  description
         * @param complexity   complexity
         * @param depth        depth
         * @param path         path
         * @param parentStepId parent Step Id
         * @return 执行结果
         */
        public TaskPlanStep(String id, String title, String description, String complexity,
                            int depth, String path, String parentStepId) {
            this.id = id;
            this.title = title;
            this.description = description;
            this.complexity = complexity;
            this.depth = depth;
            this.path = path;
            this.parentStepId = parentStepId;
            this.status = "pending";
            this.retryCount = 0;
        }
    }

    // ===== 客户端 -> 服务端 消息 =====

    /**
     * user_message：用户发起一轮对话。
     */
    public static class UserMessage {
        public String type;       // "user_message"
        public String sessionId;
        public String content;
        public String workspaceDir;
    }

    /**
     * plan_confirm_result：用户对任务计划的确认结果。
     */
    public static class PlanConfirm {
        public String type;       // "plan_confirm_result"
        public String sessionId;
        public boolean approved;
        public List<String> approvedStepIds;

        /**
         * Plan Confirm。
         *
         * @return 执行结果
         */
        public PlanConfirm() {
        }

        /**
         * Plan Confirm。
         *
         * @param type            type
         * @param sessionId       session Id
         * @param approved        approved
         * @param approvedStepIds approved Step Ids
         * @return 执行结果
         */
        public PlanConfirm(String type, String sessionId, boolean approved, List<String> approvedStepIds) {
            this.type = type;
            this.sessionId = sessionId;
            this.approved = approved;
            this.approvedStepIds = approvedStepIds;
        }
    }

    /**
     * cancel：取消当前运行。
     */
    public static class Cancel {
        public String type;       // "cancel"
        public String sessionId;
    }

    // ===== 事件构造助手 =====

    /**
     * 构造文本消息事件。
     *
     * @param content 助手文本（或中间输出）
     * @param done    是否为最终结果（true 表示本轮结束）
     * @return text 事件
     */
    public static WsEvent text(String content, boolean done) {
        Map<String, Object> d = new LinkedHashMap<>();
        d.put("content", content);
        d.put("done", done);
        return WsEvent.of("text", d);
    }

    /**
     * 构造工具开始事件（下发工具名与入参，供前端展示执行过程）。
     *
     * @param id   工具调用唯一 ID
     * @param name 工具名
     * @param args 入参（已解析为 JSON 对象或原字符串）
     * @return tool_start 事件
     */
    public static WsEvent toolStart(String id, String name, Object args) {
        Map<String, Object> d = new LinkedHashMap<>();
        d.put("id", id);
        d.put("name", name);
        d.put("args", args);
        return WsEvent.of("tool_start", d);
    }

    /**
     * 构造工具结束事件（下发工具名与结果，结果超长会被截断）。
     *
     * @param id     工具调用唯一 ID
     * @param name   工具名
     * @param result 工具返回文本
     * @return tool_end 事件
     */
    public static WsEvent toolEnd(String id, String name, String result) {
        Map<String, Object> d = new LinkedHashMap<>();
        d.put("id", id);
        d.put("name", name);
        d.put("result", result);
        return WsEvent.of("tool_end", d);
    }

    /**
     * 构造任务计划事件（下发完整步骤列表）。
     *
     * @param steps 协议步骤列表
     * @return task_plan 事件
     */
    public static WsEvent taskPlan(List<TaskPlanStep> steps) {
        Map<String, Object> d = new LinkedHashMap<>();
        d.put("steps", steps);
        return WsEvent.of("task_plan", d);
    }

    /**
     * 构造单步状态事件（running / done / failed / skipped 等）。
     *
     * @param id     步骤 ID
     * @param status 状态值
     * @param title  步骤标题（可为 null，忽略时不下发）
     * @return task_step 事件
     */
    public static WsEvent taskStep(String id, String status, String title) {
        Map<String, Object> d = new LinkedHashMap<>();
        d.put("id", id);
        d.put("status", status);
        if (title != null) {
            d.put("title", title);
        }
        return WsEvent.of("task_step", d);
    }

    /**
     * 构造计划确认提示事件（告知前端待授权步骤数与 ID 列表）。
     *
     * @param stepsCount   总步骤数
     * @param pendingCount 待授权步骤数
     * @param pendingSteps 待授权步骤 ID 列表
     * @return task_plan_confirm 事件
     */
    public static WsEvent taskPlanConfirm(int stepsCount, int pendingCount, List<String> pendingSteps) {
        Map<String, Object> d = new LinkedHashMap<>();
        d.put("stepsCount", stepsCount);
        d.put("pendingCount", pendingCount);
        d.put("pendingSteps", pendingSteps);
        return WsEvent.of("task_plan_confirm", d);
    }

    /**
     * 构造任务完成事件（下发总结文本）。
     *
     * @param summary 执行总结（无结果时回退 "已完成"）
     * @return task_done 事件
     */
    public static WsEvent taskDone(String summary) {
        Map<String, Object> d = new LinkedHashMap<>();
        d.put("summary", summary);
        return WsEvent.of("task_done", d);
    }

    /**
     * 构造任务暂停事件（取消或用户未授权时下发）。
     *
     * @param reason 暂停原因
     * @return task_pause 事件
     */
    public static WsEvent taskPause(String reason) {
        Map<String, Object> d = new LinkedHashMap<>();
        d.put("reason", reason);
        return WsEvent.of("task_pause", d);
    }

    /**
     * 构造错误事件。
     *
     * @param message 错误描述
     * @return error 事件
     */
    public static WsEvent error(String message) {
        Map<String, Object> d = new LinkedHashMap<>();
        d.put("message", message);
        return WsEvent.of("error", d);
    }

    /**
     * 构造上下文信息事件（透传任意上下文 Map）。
     *
     * @param info 上下文键值对
     * @return context_info 事件
     */
    public static WsEvent contextInfo(Map<String, Object> info) {
        return WsEvent.of("context_info", info);
    }
}
