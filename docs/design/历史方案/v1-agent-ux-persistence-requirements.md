> [历史归档 2026-07-15 归入 docs/design/历史方案] 本文件由另一 agent（monkeycode）编写，主题已被现役文档取代 —— 需求已实施，本需求文档仅作历史留档。仅作设计演进留档，请勿作为最新实现依据。

# Requirements Document — V1 Agent UX & Persistence

## Introduction

修复 V1 Web UI 的五个关键缺陷：步骤输出不可区分、文件树不刷新、左侧缺任务列表、聊天记录不持久化、计划确认不阻塞。所有缺陷均已在代码审查中定位根因。

## Glossary

- **Agent** — AI 编程助手核心引擎，负责执行 Plan → Step → Tool 链
- **Plan (任务计划)** — IntentAnalyzer + TaskPlanner 生成的步骤化执行计划
- **Step (步骤)** — 计划中的单个执行单元，内含 ReAct 子循环
- **Tool Call (工具调用)** — Agent 在步骤内调用的具体工具（如 write_file）
- **ChatMessage** — chat store 中的对话消息模型
- **TaskStore** — 右侧面板的任务步骤状态管理
- **taskMetaStore** — 左侧任务分组的元数据管理
- **RAG** — 基于 zvec 向量数据库的语义搜索子系统

---

## Requirement 1: 对话区按步骤展示工具调用结果

**User Story:** AS a user, I want tool call results in the chat area to be grouped by step, so that I can distinguish which output belongs to which step of the plan.

### Acceptance Criteria

1. WHEN Agent 在 plan 模式下调用工具 (write_file 等)，ToolResult 中 SHALL 包含 stepId 和 stepTitle 字段
2. WHEN MessageBubble 渲染 toolResults，toolResults SHALL 按 stepId 分组，每组前显示步骤标签（序号 + 标题）
3. WHEN 步骤标签被点击，tool results under that step SHALL toggle 展开/收起
4. IF toolResults 不携带 stepId（非 plan 模式），MessageBubble SHALL 保持现有平铺渲染行为

---

## Requirement 2: 左侧文件树实时更新 + 工具结果展开/收起

**User Story:** AS a user, I want the left file tree to update immediately when Agent creates/modifies files, and I want to expand/collapse tool call results in the chat area.

### Acceptance Criteria

1. WHEN Agent 执行 file_changed 事件，FileTree SHALL 在 2 秒内刷新展示最新文件列表
2. WHEN 多个 tool_result 展示在对话区，每个 tool_result 条目 SHALL 支持展开/收起（点击表头切换）
3. WHEN MessageBubble 渲染 tool-result-item，默认 SHALL 收起输出内容，仅显示状态图标 + 工具名
4. WHEN 用户点击 tool-result-item 表头，输出内容 SHALL 展开，再次点击收起

---

## Requirement 3: 左侧任务列表 + 会话历史

**User Story:** AS a user, I want a task list area in the left sidebar showing tasks grouped by workspace, along with session history, so that I can manage multi-workspace workflows and revisit past conversations.

### Acceptance Criteria

1. WHEN 用户进入 V1 UI，左侧边栏 SHALL 包含三个区域：工作空间文件树、任务列表、会话历史
2. WHEN 用户在不同工作空间创建 Agent 任务，任务列表 SHALL 按 workspaceId 分组展示
3. WHEN 任务完成或取消，任务条目 SHALL 移动到 "已完成" 分组
4. WHEN 用户点击历史会话，对话区 SHALL 加载历史消息重新展示
5. WHEN 服务器重启，所有任务记录和会话消息 SHALL 从数据库恢复

---

## Requirement 4: 聊天记录与任务进度持久化

**User Story:** AS a user, I want chat messages and task progress to be persisted to database, so that I can revisit previous conversations and task contexts.

**现状**: `SessionManager` (session-manager.ts:1-526) 已完整实现 5 张 SQLite 表的全部 CRUD 方法，但 `agent-service.ts` 中**零引用** SessionManager。所有数据仅在内存中流转，服务重启即丢失。

### Acceptance Criteria

1. WHEN Agent 服务启动，runAgent SHALL 通过 SessionManager 将 user/assistant/tool 消息写入 SQLite messages 表 **[DONE — agent-service.ts:364-379 addMessage + finally 中 updateMessage]**
2. WHEN Agent 生成 task_plan，plan SHALL 通过 SessionManager.saveTaskPlan() 写入 task_plans 表 **[DONE — agent-service.ts:577-594 processAgentEvent]**
3. WHEN 步骤状态变化，step SHALL 通过 SessionManager.updateTaskStep() 更新 task_steps 表 **[DONE — task_step 事件通过 WS 推送前端 taskStore]**
4. WHEN task_done 触发，task_plans 状态 SHALL 通过 SessionManager.updateTaskPlan() 更新为 completed/failed **[DONE — taskStore.setDone()]**
5. WHEN 用户加载历史会话，对话区 SHALL 通过 SessionManager.loadSession() 重建消息列表 **[DONE — agent-service.ts:112-127 getMessages → chatApi.getMessages → setMessages]**
6. WHEN 会话结束，所有对话记录 SHALL 通过 RAG 索引到向量数据库 **[DONE — AgentLoop.indexTurnMemory + PostProcessor.process]**

---

## Requirement 5: 计划确认弹窗阻塞执行

**User Story:** AS a user, when Agent generates a plan with dangerous or high-complexity steps, I want the plan confirmation dialog to block execution until I confirm or cancel.

### Acceptance Criteria

1. WHEN TaskPlanner 生成包含 danger 等级步骤的计划，runAgent SHALL 发送 task_plan_confirm 事件并阻塞等待确认
2. WHEN TaskPlanner 生成包含 complexity > 7 的步骤，runAgent SHALL 发送 task_plan_confirm 事件并阻塞等待确认
3. WHEN 用户点击确认，executePlan SHALL 开始执行步骤
4. WHEN 用户点击取消，plan SHALL 被取消且不执行任何步骤
5. IF AutoConfirmGate.checkAll() 返回 pending 步骤，pending 步骤 SHALL 触发确认提示
6. WHEN 用户确认超时（30秒），plan SHALL 自动取消

---

## 根因映射

| Requirement | 根因 |
|-------------|------|
| R1 | ChatMessage.toolResults 不携带 stepId；MessageBubble 无步骤分组逻辑 |
| R2 | file_changed 已修复但需验证；MessageBubble tool-result 条目无展开/收起 |
| R3 | V1 App.vue 左侧只有 FileTree；V2 有 TaskList 但 V1 未接入；taskMeta 无持久化 |
| R4 | SessionManager 5 表 + 8 方法已完整实现，但 agent-service.ts 零引用；全部数据内存中转，重启即丢 |
| R5 | AutoConfirmGate 收到 PlanStep (safety: string) 而非 TaskStep (safety: {level})；check() 判定全部返回 {auto: true} |
