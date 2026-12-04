package com.moforge.core.tools;

import com.moforge.core.model.*;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

/**
 * 任务清单工具集 — 让 AI Agent 维护一份多步骤开发任务的清单，跟踪状态与优先级。
 *
 * <p>工具列表：
 * - task_create: 创建任务清单（支持多个任务，含 content/status/priority）
 * - task_update: 按任务 ID 更新状态或描述并汇报进度
 * 清单保存在进程内存中，以 task_create 返回的列表 ID 作为主键检索。</p>
 *
 * @author jizhen
 * @CreateDate: 2026/9/17 03:55
 * @Version: 1.0
 */
public class TaskTools {

    /**
     * 任务清单存储：键为 task_create 返回的任务列表 ID，值为该列表下的任务项集合（进程内内存）
     */
    private static final Map<String, List<TaskItem>> taskStore = new ConcurrentHashMap<>();

    /**
     * 单个任务项：含唯一 ID、描述、状态与优先级
     */
    static class TaskItem {
        String id;
        String content;
        String status;
        String priority;

        /**
         * Task Item。
         *
         * @param id       id
         * @param content  content
         * @param status   status
         * @param priority priority
         * @return 执行结果
         */
        TaskItem(String id, String content, String status, String priority) {
            this.id = id;
            this.content = content;
            this.status = status;
            this.priority = priority;
        }
    }

    /**
     * 将任务状态映射为终端可视的状态图标。
     *
     * @param s 状态字符串（pending/in_progress/completed/cancelled，null 视为 pending）
     * @return 对应的图标文本（如 [x]、[~]、[ ]、[-]）
     */
    static String statusIcon(String s) {
        switch (s != null ? s : "pending") {
            case "in_progress":
                return "[~]";
            case "completed":
                return "[x]";
            case "cancelled":
                return "[-]";
            default:
                return "[ ]";
        }
    }

    /**
     * 创建任务工具集（task_create + task_update）。
     *
     * @return 工具列表
     */
    public static List<Tool> createAll() {
        return List.of(taskCreate(), taskUpdate());
    }

    // ================================================================
    // task_create
    // ================================================================

    /**
     * 创建 task_create 工具：批量创建任务清单，返回带图标的清单预览与列表 ID。风险 SAFE。
     *
     * @return task_create 工具实例
     */
    public static Tool taskCreate() {

        /**
         * Tool。
         *
         * @return 执行结果
         */
        return new Tool() {

            /**
             * definition。
             *
             * @return 执行结果
             */
            @Override
            public ToolDefinition definition() {
                return new ToolDefinition(new ToolFunction(
                        "task_create",
                        "Create a task list for tracking complex multi-step development tasks. Each task has content, status, and priority.",
                        Map.of(
                                "type", "object",
                                "properties", Map.of(
                                        "tasks", Map.of(
                                                "type", "array",
                                                "description", "Task list",
                                                "items", Map.of(
                                                        "type", "object",
                                                        "properties", Map.of(
                                                                "content", Map.of("type", "string", "description", "Task description"),
                                                                "status", Map.of("type", "string", "description", "pending/in_progress/completed/cancelled"),
                                                                "priority", Map.of("type", "string", "description", "high/medium/low")
                                                        ),
                                                        "required", List.of("content")
                                                )
                                        ),
                                        "title", Map.of("type", "string", "description", "Task list title")
                                ),
                                "required", List.of("tasks")
                        )
                ));
            }

            /**
             * 返回该工具的风险等级，供 HITL 授权门禁判定。
             *
             * @return 执行结果
             */
            @Override
            public RiskLevel riskLevel() {
                return RiskLevel.SAFE;
            }

            /**
             * 判断执行前是否需要用户显式授权。
             *
             * @return 执行结果
             */
            @Override
            public boolean requiresApproval() {
                return false;
            }

            @SuppressWarnings("unchecked")
            @Override

            /**
             * 执行该工具的具体逻辑，返回结构化结果。
             *
             * @param String String
             * @param params params
             * @param context context
             *
             * @return 执行结果
             */
            public ToolResult execute(Map<String, Object> params, ToolContext context) {
                List<Map<String, Object>> tasks = (List<Map<String, Object>>) params.get("tasks");
                String title = (String) params.getOrDefault("title", "Tasks");
                String id = "task_" + System.currentTimeMillis();
                List<TaskItem> items = new ArrayList<>();

                for (int i = 0; i < tasks.size(); i++) {
                    Map<String, Object> t = tasks.get(i);
                    String content = (String) t.get("content");
                    String status = (String) t.getOrDefault("status", "pending");
                    String priority = (String) t.getOrDefault("priority", "medium");
                    items.add(new TaskItem(id + "_" + i, content, status, priority));
                }
                taskStore.put(id, items);

                StringBuilder sb = new StringBuilder("# " + title + "\n");
                for (TaskItem item : items) {
                    sb.append(statusIcon(item.status)).append(" ").append(item.content)
                            .append(" (").append(item.priority).append(")\n");
                }
                sb.append("\nID: ").append(id);
                return new ToolResult(true, sb.toString(), null);
            }
        };
    }

    // ================================================================
    // task_update
    // ================================================================

    /**
     * 创建 task_update 工具：按任务 ID 更新状态/描述，并汇报完成进度。风险 SAFE。
     *
     * @return task_update 工具实例
     */
    public static Tool taskUpdate() {

        /**
         * Tool。
         *
         * @return 执行结果
         */
        return new Tool() {

            /**
             * definition。
             *
             * @return 执行结果
             */
            @Override
            public ToolDefinition definition() {
                return new ToolDefinition(new ToolFunction(
                        "task_update",
                        "Update task statuses in a task list. Pass the task list ID and updates array.",
                        Map.of(
                                "type", "object",
                                "properties", Map.of(
                                        "task_id", Map.of("type", "string", "description", "Task list ID from task_create"),
                                        "updates", Map.of(
                                                "type", "array",
                                                "description", "Updates to apply",
                                                "items", Map.of(
                                                        "type", "object",
                                                        "properties", Map.of(
                                                                "id", Map.of("type", "string", "description", "Task ID"),
                                                                "status", Map.of("type", "string", "description", "New status"),
                                                                "content", Map.of("type", "string", "description", "New description")
                                                        ),
                                                        "required", List.of("id")
                                                )
                                        )
                                ),
                                "required", List.of("task_id", "updates")
                        )
                ));
            }

            /**
             * 返回该工具的风险等级，供 HITL 授权门禁判定。
             *
             * @return 执行结果
             */
            @Override
            public RiskLevel riskLevel() {
                return RiskLevel.SAFE;
            }

            /**
             * 判断执行前是否需要用户显式授权。
             *
             * @return 执行结果
             */
            @Override
            public boolean requiresApproval() {
                return false;
            }

            @SuppressWarnings("unchecked")
            @Override

            /**
             * 执行该工具的具体逻辑，返回结构化结果。
             *
             * @param String String
             * @param params params
             * @param context context
             *
             * @return 执行结果
             */
            public ToolResult execute(Map<String, Object> params, ToolContext context) {
                String taskId = (String) params.get("task_id");
                List<Map<String, Object>> updates = (List<Map<String, Object>>) params.get("updates");
                List<TaskItem> items = taskStore.get(taskId);
                if (items == null) return new ToolResult(false, "", "Task list " + taskId + " not found");

                for (Map<String, Object> u : updates) {
                    String uid = (String) u.get("id");
                    for (TaskItem item : items) {
                        if (item.id.equals(uid)) {
                            if (u.containsKey("status")) item.status = (String) u.get("status");
                            if (u.containsKey("content")) item.content = (String) u.get("content");
                        }
                    }
                }

                int completed = 0;
                StringBuilder sb = new StringBuilder();
                for (TaskItem item : items) {
                    sb.append(statusIcon(item.status)).append(" ").append(item.content).append("\n");
                    if ("completed".equals(item.status)) completed++;
                }
                sb.append("\nProgress: ").append(completed).append("/").append(items.size()).append(" completed");
                return new ToolResult(true, sb.toString(), null);
            }
        };
    }
}
