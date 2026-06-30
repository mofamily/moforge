package com.aitool.core.tools;

import com.aitool.core.model.*;

import java.util.*;
import java.util.concurrent.ConcurrentHashMap;

public class TaskTools {

    private static final Map<String, List<TaskItem>> taskStore = new ConcurrentHashMap<>();

    static class TaskItem {
        String id;
        String content;
        String status;
        String priority;
        TaskItem(String id, String content, String status, String priority) {
            this.id = id;
            this.content = content;
            this.status = status;
            this.priority = priority;
        }
    }

    static String statusIcon(String s) {
        switch (s != null ? s : "pending") {
            case "in_progress": return "[~]";
            case "completed": return "[x]";
            case "cancelled": return "[-]";
            default: return "[ ]";
        }
    }

    public static List<Tool> createAll() {
        return List.of(taskCreate(), taskUpdate());
    }

    // ================================================================
    // task_create
    // ================================================================
    public static Tool taskCreate() {
        return new Tool() {
            @Override public ToolDefinition definition() {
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
            @Override public RiskLevel riskLevel() { return RiskLevel.SAFE; }
            @Override public boolean requiresApproval() { return false; }

            @SuppressWarnings("unchecked")
            @Override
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
    public static Tool taskUpdate() {
        return new Tool() {
            @Override public ToolDefinition definition() {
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
            @Override public RiskLevel riskLevel() { return RiskLevel.SAFE; }
            @Override public boolean requiresApproval() { return false; }

            @SuppressWarnings("unchecked")
            @Override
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
