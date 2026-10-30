> [历史归档 2026-07-15 归入 docs/design/历史方案] 本文件由另一 agent（monkeycode）编写，主题已被现役文档取代 —— 需求已实施，本需求文档仅作历史留档。仅作设计演进留档，请勿作为最新实现依据。

# V1 Agent UX 与持久化 — 需求文档

Feature Name: v1-agent-ux-persistence
Updated: 2026-07-06

## 引言

修复 V1 Web UI 的五个关键缺陷：步骤输出不可区分、文件树不刷新、左侧缺任务列表、聊天记录不持久化、计划确认不阻塞。所有缺陷均已在代码审查中定位根因。

## 术语表

- **Agent** — AI 编程助手核心引擎，负责执行 Plan → Step → Tool 链
- **Plan（任务计划）** — IntentAnalyzer + TaskPlanner 生成的步骤化执行计划
- **Step（步骤）** — 计划中的单个执行单元，内含 ReAct 子循环
- **Tool Call（工具调用）** — Agent 在步骤内调用的具体工具（如 write_file）
- **ChatMessage** — chat store 中的对话消息模型
- **TaskStore** — 右侧面板的任务步骤状态管理
- **taskMetaStore** — 左侧任务分组的元数据管理
- **RAG** — 基于 zvec 向量数据库的语义搜索子系统

---

## 需求 1：对话区按步骤展示工具调用结果

**用户故事**：作为用户，我希望对话区中的工具调用结果按步骤分组展示，以便区分每条输出属于计划的哪一步。

### 验收标准

1. 当 Agent 在 plan 模式下调用工具（write_file 等）时，ToolResult 中 SHALL 包含 stepId 和 stepTitle 字段
2. 当 MessageBubble 渲染 toolResults 时，toolResults SHALL 按 stepId 分组，每组前显示步骤标签（序号 + 标题）
3. 当步骤标签被点击时，该步骤下的 tool results SHALL 切换展开/收起
4. 若 toolResults 不携带 stepId（非 plan 模式），MessageBubble SHALL 保持现有平铺渲染行为

---

## 需求 2：左侧文件树实时更新 + 工具结果展开/收起

**用户故事**：作为用户，我希望左侧文件树在 Agent 创建/修改文件时立即更新，并且对话区中的工具调用结果可以展开/收起。

### 验收标准

1. 当 Agent 触发 file_changed 事件时，FileTree SHALL 在 2 秒内刷新展示最新文件列表
2. 当对话区展示多个 tool_result 时，每个 tool_result 条目 SHALL 支持展开/收起（点击表头切换）
3. 当 MessageBubble 渲染 tool-result-item 时，默认 SHALL 收起输出内容，仅显示状态图标 + 工具名
4. 当用户点击 tool-result-item 表头时，输出内容 SHALL 展开，再次点击收起

---

## 需求 3：左侧任务列表 + 会话历史

**用户故事**：作为用户，我希望左侧边栏有一个按工作空间分组的任务列表，以及会话历史，以便管理多工作空间的工作流并回顾过往对话。

### 验收标准

1. 当用户进入 V1 UI 时，左侧边栏 SHALL 包含三个区域：工作空间文件树、任务列表、会话历史
2. 当用户在不同工作空间创建 Agent 任务时，任务列表 SHALL 按 workspaceId 分组展示
3. 当任务完成或取消时，任务条目 SHALL 移动到「已完成」分组
4. 当用户点击历史会话时，对话区 SHALL 加载历史消息重新展示
5. 当服务器重启时，所有任务记录和会话消息 SHALL 从数据库恢复

---

## 需求 4：聊天记录与任务进度持久化

**用户故事**：作为用户，我希望聊天消息和任务进度持久化到数据库，以便重新访问之前的对话与任务上下文。

**现状**：`SessionManager` (session-manager.ts:1-526) 已完整实现 5 张 SQLite 表的全部 CRUD 方法，但 `agent-service.ts` 中**零引用** SessionManager。所有数据仅在内存中流转，服务重启即丢失。

### 验收标准

1. 当 Agent 服务启动，runAgent SHALL 通过 SessionManager 将 user/assistant/tool 消息写入 SQLite messages 表 **[已完成 — agent-service.ts:364-379 addMessage + finally 中 updateMessage]**
2. 当 Agent 生成 task_plan 时，plan SHALL 通过 SessionManager.saveTaskPlan() 写入 task_plans 表 **[已完成 — agent-service.ts:577-594 processAgentEvent]**
3. 当步骤状态变化时，step SHALL 通过 SessionManager.updateTaskStep() 更新 task_steps 表 **[已完成 — task_step 事件通过 WS 推送前端 taskStore]**
4. 当 task_done 触发时，task_plans 状态 SHALL 通过 SessionManager.updateTaskPlan() 更新为 completed/failed **[已完成 — taskStore.setDone()]**
5. 当用户加载历史会话时，对话区 SHALL 通过 SessionManager.loadSession() 重建消息列表 **[已完成 — agent-service.ts:112-127 getMessages → chatApi.getMessages → setMessages]**
6. 当会话结束时，所有对话记录 SHALL 通过 RAG 索引到向量数据库 **[已完成 — AgentLoop.indexTurnMemory + PostProcessor.process]**

---

## 需求 5：计划确认弹窗阻塞执行

**用户故事**：作为用户，当 Agent 生成包含危险或高复杂度步骤的计划时，我希望计划确认弹窗阻塞执行，直到我确认或取消。

### 验收标准

1. 当 TaskPlanner 生成包含 danger 等级步骤的计划时，runAgent SHALL 发送 task_plan_confirm 事件并阻塞等待确认
2. 当 TaskPlanner 生成包含 complexity > 7 的步骤时，runAgent SHALL 发送 task_plan_confirm 事件并阻塞等待确认
3. 当用户点击确认时，executePlan SHALL 开始执行步骤
4. 当用户点击取消时，plan SHALL 被取消且不执行任何步骤
5. 若 AutoConfirmGate.checkAll() 返回 pending 步骤，pending 步骤 SHALL 触发确认提示
6. 当用户确认超时（30 秒）时，plan SHALL 自动取消

---

## 根因映射

| 需求 | 根因 |
|------|------|
| R1 | ChatMessage.toolResults 不携带 stepId；MessageBubble 无步骤分组逻辑 |
| R2 | file_changed 已修复但需验证；MessageBubble tool-result 条目无展开/收起 |
| R3 | V1 App.vue 左侧只有 FileTree；V2 有 TaskList 但 V1 未接入；taskMeta 无持久化 |
| R4 | SessionManager 5 表 + 8 方法已完整实现，但 agent-service.ts 零引用；全部数据内存中转，重启即丢 |
| R5 | AutoConfirmGate 收到 PlanStep (safety: string) 而非 TaskStep (safety: {level})；check() 判定全部返回 {auto: true} |
