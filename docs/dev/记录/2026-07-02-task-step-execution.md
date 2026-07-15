# 2026-07-02 任务拆解与步骤执行

## 概述

本次为 AI Coding Tool 新增完整的任务拆解与步骤执行引擎。Agent 不再仅做简单的 ReAct 循环，而是能够：
1. 通过 IntentAnalyzer+TaskPlanner 将复杂任务拆解为有序步骤列表
2. 用户确认计划后，AgentLoop.executePlan() 逐步执行每个步骤
3. 每步运行独立的 ReAct 子循环，失败时同方式重试3次→换方式1次→暂停告知用户
4. 步骤状态、工具调用详情实时推送到 Web/Desktop/CLI 三端
5. 任务计划/步骤/工具调用记录持久化到 SQLite

## 新增文件

| 文件 | 说明 |
|------|------|
| `packages/desktop/src/stores/task.ts` | 桌面端任务状态管理 (Pinia Store) |

## 修改文件

| 文件 | 改动 |
|------|------|
| `packages/core/src/index.ts` | 新增 ExecutionPlan/PlanStep/TaskStepRecord/ToolCallRecord 接口；AgentEvent 扩展 4 个 task 事件 |
| `packages/core/src/agent/agent-loop.ts` | 新增 executePlan() 302行: 逐步 ReAct 子循环 + 三阶段失败重试 |
| `packages/core/src/session/session-manager.ts` | task_plans/task_steps/task_tool_calls 三表 + 7 CRUD 方法 |
| `java/.../SessionManager.java` | 同步新增 3 张 task 表 + 4 索引 |
| `web/server/src/services/agent-service.ts` | 移除旧的 tool_start↔task_step hack；改为 executePlan()/run() 双分支；processAgentEvent 统一事件路由 |
| `web/server/src/types/index.ts` | WSMessage 扩展 planId/stepIndex/reason |
| `web/src/stores/task.ts` | 扩展 plan/paused/progress/runningStep 字段 |
| `web/src/composables/useAgent.ts` | 对接 task_plan/step/pause/done 事件 |
| `web/src/types.ts` | WSMessage 扩展 task_pause |
| `web/src/components/TaskPanel.vue` | 重写: 进度条/步骤详情展开/暂停横幅/步骤序号 |
| `desktop/src/composables/useAgent.ts` | 集成 TaskStore + task 事件处理 |
| `desktop/src/types.ts` | WSMessage 扩展 planId/stepId/reason/status |
| `cli/src/chat-loop.ts` | IntentAnalyzer+TaskPlanner 双分支 executePlan/run + 终端彩色任务进度 |

## 数据库新增

| 表 | 字段 | 索引 |
|----|------|------|
| `task_plans` | id, session_id, user_message, goal, scope, constraints_json, steps_count, status, current_step_index, total_complexity, estimated_duration, started_at, completed_at, created_at | session_id |
| `task_steps` | id, plan_id, step_index, title, description, status, safety, complexity, dependencies_json, tool_calls_json, result_summary, error_message, started_at, completed_at, created_at | plan_id |
| `task_tool_calls` | id, step_id, plan_id, tool_name, request_json, response_json, status, duration_ms, created_at | step_id, plan_id, tool_name |

## AgentEvent 新增

| 事件 | 触发时机 | 数据 |
|------|---------|------|
| `task_plan` | 计划生成后 | planId, steps[] (id, index, title, description, safety, complexity, dependencies) |
| `task_step` | 每步状态变更 | planId, stepId, stepIndex, status (running/completed/failed/skipped), detail, result |
| `task_pause` | 失败耗尽后暂停 | planId, stepId, reason, message |
| `task_done` | 全部完成 | planId |

## 失败处理策略

```
步骤开始 → 同方式重试(最多3次) → 仍失败 → 换方式重试(1次) → 仍失败 → task_pause 暂停，告知用户
```

## 编译验证

- `packages/core` - TypeScript 编译通过
- `packages/cli` - TypeScript 编译通过
- `packages/web/server` - TypeScript 编译通过
- `packages/desktop` - vue-tsc 编译通过

## 测试验证

- 核心单元测试 55/55 通过 (vitest)

## 设计文档

- `/design/task-step-execution/design.md` — 完整设计文档 696 行，含表 DDL、AgentEvent 定义、executePlan 伪代码、数据流图
