# 任务拆解与步骤执行 — 完整设计方案

> 版本: 1.1 | 日期: 2026-07-02 | 状态: 待实施 | 已按用户反馈更新

---

## 一、需求概览

### 用户期望流程

```
用户输入 "分析数据存储设计"
  → Agent 自动分解为步骤列表
  → UI 展示计划 → 用户确认/修改计划 → 确认后开始执行
  → 按序执行每个步骤：
      步骤有依赖 → 等待前置步骤完成后开始
      步骤无依赖 → 直接开始
  → 步骤失败处理：
      重试 N 次（同方式）
      → 仍失败 → 换方式重试
      → 仍失败 → 停止，告知用户，由用户判断
  → 每步的工具调用（请求/响应）实时反馈到 UI
  → 用户可展开步骤查看子工具调用详情
  → 支持会话切换后恢复历史任务记录
```

### 现状差距

| 层次 | 问题 | 严重度 |
|------|------|:---:|
| **AgentEvent 类型** | 无 `task_plan`/`task_step`/`task_done` 事件 | 致命 |
| **AgentLoop** | 对计划完全无感知，不知道执行到第几步 | 致命 |
| **规划→执行桥接** | agent-service.ts 靠 `tool_start=tool_end` 1:1 映射 hack，与现实不对齐 | 高 |
| **数据持久化** | 所有 task/step/operation 记录在进程内存中，会话切换丢失 | 致命 |
| **桌面端** | 无任务进度显示 | 高 |
| **CLI** | 无任务进度显示 | 高 |
| **TaskPanel UI** | 步骤无详情展开、无进度条、无失败重试 | 中 |

---

## 二、数据库选型分析

### 可选方案对比

| 方案 | 优势 | 劣势 | 结论 |
|------|------|------|:---:|
| **SQLite (sessions.db)** | 已存在、TS+Java双端共享、WAL模式、Web服务端已接入 | 无 | **选用** |
| zvec 向量库 | 语义搜索能力强 | 不支持结构化查询、不适合记录型数据 | 不选 |
| 新建独立 SQLite | 表结构干净 | 额外维护连接、不共享会话上下文 | 不选 |
| 服务端内存 | 零延迟 | 进程重启/会话切换丢失 | 已否决 |

### 选型理由

1. **`~/.ai-coding-tool/sessions.db` 已存在**，TS (better-sqlite3 v11) 和 Java (sqlite-jdbc 3.45.3) 双端共享同一文件
2. **已有 WAL 模式 + 外键约束**，支持并发读写和级联删除
3. **已与 Web 服务端完整接入**（routes/session.ts 的 CRUD + agent-service.ts 的消息存储）
4. **自然关系**: `conversations` 1:N `task_plans` 1:N `task_steps` 1:N `task_tool_calls`，外键级联保证数据完整性
5. **不引入新依赖**，扩展现有 SessionManager 即可

---

## 三、表设计

### 3.1 现有表（不变）

```sql
-- conversations: 会话元数据
CREATE TABLE IF NOT EXISTS conversations (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    project_path TEXT NOT NULL DEFAULT '',
    model TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

-- messages: 对话消息
CREATE TABLE IF NOT EXISTS messages (
    id TEXT PRIMARY KEY,
    conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
    role TEXT NOT NULL,
    content TEXT NOT NULL DEFAULT '',
    tool_calls TEXT,
    tool_results TEXT,
    tokens INTEGER DEFAULT 0,
    created_at TEXT NOT NULL
);
```

### 3.2 新增表

#### task_plans — 任务计划

存储每次 Agent 任务执行的顶层计划。一个会话可有多条历史记录（时间序）。

```sql
CREATE TABLE IF NOT EXISTS task_plans (
    id TEXT PRIMARY KEY,
    session_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
    user_message TEXT NOT NULL,
    goal TEXT NOT NULL DEFAULT '',
    scope TEXT NOT NULL DEFAULT '',
    constraints_json TEXT NOT NULL DEFAULT '[]',
    steps_count INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'pending'
        CHECK (status IN ('pending','running','completed','failed','cancelled')),
    current_step_index INTEGER NOT NULL DEFAULT 0,
    total_complexity INTEGER,
    estimated_duration TEXT,
    started_at TEXT,
    completed_at TEXT,
    created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_task_plans_session
    ON task_plans(session_id, created_at);
```

| 字段 | 类型 | 说明 |
|------|------|------|
| `id` | TEXT PK | UUID |
| `session_id` | TEXT FK | 关联 conversations，级联删除 |
| `user_message` | TEXT | 触发此次任务的用户原始输入 |
| `goal` | TEXT | IntentAnalyzer 提取的目标 |
| `scope` | TEXT | IntentAnalyzer 提取的范围 |
| `constraints_json` | TEXT | 约束条件 JSON 数组 |
| `steps_count` | INTEGER | 步骤总数（冗余，方便快速展示） |
| `status` | TEXT | pending/running/completed/failed/cancelled |
| `current_step_index` | INTEGER | 当前执行到第几步（从0开始） |
| `total_complexity` | INTEGER | 总复杂度评分 |
| `estimated_duration` | TEXT | 预估耗时（如 "5-10分钟"） |
| `started_at` | TEXT | ISO 8601 开始时间 |
| `completed_at` | TEXT | ISO 8601 完成时间 |
| `created_at` | TEXT | ISO 8601 创建时间 |

#### task_steps — 任务步骤

存储计划中每个步骤的执行状态和结果。

```sql
CREATE TABLE IF NOT EXISTS task_steps (
    id TEXT PRIMARY KEY,
    plan_id TEXT NOT NULL REFERENCES task_plans(id) ON DELETE CASCADE,
    step_index INTEGER NOT NULL,
    title TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'pending'
        CHECK (status IN ('pending','running','completed','failed','skipped')),
    safety TEXT NOT NULL DEFAULT 'safe'
        CHECK (safety IN ('safe','risky','dangerous')),
    complexity TEXT NOT NULL DEFAULT 'simple'
        CHECK (complexity IN ('simple','moderate','complex')),
    dependencies_json TEXT NOT NULL DEFAULT '[]',
    tool_calls_json TEXT NOT NULL DEFAULT '[]',
    result_summary TEXT NOT NULL DEFAULT '',
    error_message TEXT,
    started_at TEXT,
    completed_at TEXT,
    created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_task_steps_plan
    ON task_steps(plan_id, step_index);
```

| 字段 | 类型 | 说明 |
|------|------|------|
| `id` | TEXT PK | UUID 或 `step_N` 格式 |
| `plan_id` | TEXT FK | 关联 task_plans，级联删除 |
| `step_index` | INTEGER | 步骤序号 (0-based) |
| `title` | TEXT | 步骤标题（≤50字） |
| `description` | TEXT | 步骤详细描述 |
| `status` | TEXT | pending/running/completed/failed/skipped |
| `safety` | TEXT | 安全等级 |
| `complexity` | TEXT | 复杂度 |
| `dependencies_json` | TEXT | 依赖步骤ID数组 `["step_0","step_1"]` |
| `tool_calls_json` | TEXT | 工具调用摘要（id + name + status，不含完整 request/response），用于步骤面板快速展示 |
| `result_summary` | TEXT | 步骤结果摘要 |
| `error_message` | TEXT | 失败原因 |
| `started_at` | TEXT | ISO 8601 |
| `completed_at` | TEXT | ISO 8601 |
| `created_at` | TEXT | ISO 8601 |

**`tool_calls_json` 字段格式** (JSON 数组，仅摘要):

```json
[
  { "id": "call_abc123", "toolName": "read_file", "status": "success", "durationMs": 45 },
  { "id": "call_def456", "toolName": "search_code", "status": "error", "durationMs": 1200 }
]
```

#### task_tool_calls — 工具调用明细（独立表，支持后续行为分析）

独立存储每次工具调用的完整 request/response，支持后续按用户习惯分析、操作频率统计、常用工具排行等。

```sql
CREATE TABLE IF NOT EXISTS task_tool_calls (
    id TEXT PRIMARY KEY,
    step_id TEXT NOT NULL REFERENCES task_steps(id) ON DELETE CASCADE,
    plan_id TEXT NOT NULL REFERENCES task_plans(id) ON DELETE CASCADE,
    tool_name TEXT NOT NULL,
    request_json TEXT NOT NULL DEFAULT '{}',
    response_json TEXT NOT NULL DEFAULT '{}',
    status TEXT NOT NULL DEFAULT 'success'
        CHECK (status IN ('success','error','timeout')),
    duration_ms INTEGER,
    created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_task_tool_calls_step
    ON task_tool_calls(step_id, created_at);

CREATE INDEX IF NOT EXISTS idx_task_tool_calls_plan
    ON task_tool_calls(plan_id, created_at);

CREATE INDEX IF NOT EXISTS idx_task_tool_calls_name
    ON task_tool_calls(tool_name, created_at);

CREATE INDEX IF NOT EXISTS idx_task_tool_calls_session
    ON task_tool_calls(plan_id, tool_name);
```

> 独立表的设计目的：后期可对历史操作记录进行总结归档，提取用户工具使用习惯（如最常用工具 Top 10、平均每次会话调用工具次数、频繁失败的工具排名），为 Agent 行为优化提供数据基础。

---

## 四、核心架构修正

### 4.1 AgentEvent 类型扩展

```typescript
// packages/core/src/index.ts

export type AgentEvent =
  | { type: 'text'; content: string }
  | { type: 'tool_start'; toolCallId: string; toolName: string; params: Record<string, unknown>; riskLevel: RiskLevel; requiresApproval: boolean }
  | { type: 'tool_end'; toolCallId: string; toolName: string; result: ToolResult }
  | { type: 'tool_approval_request'; message: string }
  | { type: 'error'; message: string }
  | { type: 'done' }
  | { type: 'context_info'; metadata: { topicsReferenced: string[]; turnsRetrieved: number[]; tokenBreakdown: Record<string, number> } }
  // ====== 新增 ======
  | { type: 'task_plan'; planId: string; steps: TaskStepEvent[] }
  | { type: 'task_step'; planId: string; stepId: string; stepIndex: number; status: 'running'|'completed'|'failed'|'skipped'; detail?: string; result?: string }
  | { type: 'task_pause'; planId: string; stepId: string; reason: string; message: string }
  | { type: 'task_done'; planId: string };

interface TaskStepEvent {
  id: string;
  index: number;
  title: string;
  description: string;
  safety: 'safe' | 'risky' | 'dangerous';
  complexity: 'simple' | 'moderate' | 'complex';
  dependencies: string[];
}
```

### 4.2 AgentLoop 新增 executePlan() 方法

```typescript
// agent-loop.ts

/**
 * 按计划逐步执行任务。
 * 每个步骤内运行独立的 ReAct 循环，失败时重试+换方式。
 */
async *executePlan(
  userMessage: string,
  plan: TaskPlan,
): AsyncIterable<AgentEvent> {
  const maxStepTurns = 8;
  const maxRetries = 3;        // 同方式最多重试3次
  const maxAlternativeRetries = 1;  // 换方式最多1次

  // 1. 发送计划给 UI
  const stepEvents: TaskStepEvent[] = plan.steps.map(s => ({
    id: s.id, index: s.index,
    title: s.description, description: s.expectedOutcome || '',
    safety: s.safety, complexity: s.complexity,
    dependencies: s.dependencies || [],
  }));
  yield { type: 'task_plan', planId: plan.id, steps: stepEvents };

  // 2. 逐步执行
  for (let i = 0; i < plan.steps.length; i++) {
    const step = plan.steps[i];

    // 检查依赖：所有前置步骤必须已完成
    if (step.dependencies?.length) {
      const unmet = step.dependencies.filter(depId =>
        plan.steps.find(s => s.id === depId)?.status !== 'completed'
      );
      if (unmet.length > 0) continue; // 跳过，等后续重试
    }

    yield { type: 'task_step', planId: plan.id, stepId: step.id, stepIndex: i, status: 'running' };

    let success = false;
    let lastError = '';

    // ===== 阶段1: 同方式重试 (最多 maxRetries 次) =====
    for (let attempt = 0; attempt < maxRetries && !success; attempt++) {
      try {
        const stepContext = buildStepContext(step, plan, i, attempt, 'same');
        this.contextInject(stepContext);
        const stepResult = await this.runStepReAct(userMessage, step, maxStepTurns);
        success = true;
        yield { type: 'task_step', planId: plan.id, stepId: step.id, stepIndex: i,
          status: 'completed', detail: stepResult.summary, result: stepResult.output };
      } catch (err) {
        lastError = err instanceof Error ? err.message : String(err);
        if (attempt < maxRetries - 1) {
          yield { type: 'task_step', planId: plan.id, stepId: step.id, stepIndex: i,
            status: 'running',
            detail: `第 ${attempt + 1} 次重试: ${lastError}` };
        }
      }
    }

    // ===== 阶段2: 换方式重试 (最多 maxAlternativeRetries 次) =====
    if (!success) {
      for (let altAttempt = 0; altAttempt < maxAlternativeRetries; altAttempt++) {
        try {
          const altContext = buildStepContext(step, plan, i, altAttempt, 'alternative');
          this.contextInject(altContext);
          const stepResult = await this.runStepReAct(userMessage, step, maxStepTurns);
          success = true;
          yield { type: 'task_step', planId: plan.id, stepId: step.id, stepIndex: i,
            status: 'completed', detail: `(换方式后成功) ${stepResult.summary}`, result: stepResult.output };
          break;
        } catch (err) {
          lastError = err instanceof Error ? err.message : String(err);
          yield { type: 'task_step', planId: plan.id, stepId: step.id, stepIndex: i,
            status: 'running',
            detail: `尝试替代方式: ${lastError}` };
        }
      }
    }

    // ===== 阶段3: 彻底失败 → 告知用户 =====
    if (!success) {
      yield { type: 'task_step', planId: plan.id, stepId: step.id, stepIndex: i,
        status: 'failed',
        detail: `步骤失败: ${lastError}\n\n已尝试 ${maxRetries} 次同方式重试 + ${maxAlternativeRetries} 次替代方式。\n请用户判断: 跳过此步骤、修改参数重试、或终止任务。` };
      yield { type: 'task_pause', planId: plan.id, stepId: step.id,
        reason: 'step_failed_exhausted', message: lastError };
      // 暂停，等待用户指令
      break;
    }
  }

  // 3. 全部完成（或暂停）
  if (plan.steps.every(s => s.status === 'completed')) {
    yield { type: 'task_done', planId: plan.id };
  }
}

/**
 * 构造步骤专属的 system prompt。
 * mode: 'same' = 同方式重试, 'alternative' = 换方式
 */
function buildStepContext(
  step: TaskStep, plan: TaskPlan, stepIndex: number,
  attempt: number, mode: 'same' | 'alternative'
): Message {
  const attemptHint = attempt > 0
    ? `这是第 ${attempt + 1} 次尝试。之前尝试失败。请尝试不同的方法来完成。`
    : '';
  const altHint = mode === 'alternative'
    ? '之前的方式未能完成此步骤。请使用完全不同的方法或工具来达成目标。'
    : '';

  return {
    role: 'system',
    content: [
      `你正在执行任务步骤 ${stepIndex + 1}/${plan.steps.length}: "${step.description}"`,
      `预期成果: ${step.expectedOutcome || '完成此步骤'}`,
      `请专注完成此步骤，不要做与该步骤无关的操作。`,
      attemptHint,
      altHint,
    ].filter(Boolean).join('\n'),
  };
}
```

**关键变更**：
- 当前 `run()` 只做全局 ReAct，新 `executePlan()` 将每个步骤作为独立的子任务执行
- 每个步骤的 system prompt 被替换为"你正在执行步骤X"，使 LLM 聚焦当前子目标
- 步骤内的 tool_start/tool_end 事件继续正常 yield，UI 可将它们归入当前步骤

### 4.3 移除服务端 hack

`agent-service.ts` 第 391-412 行的代码（靠 `tool_start`=1步骤 的映射）将被替换为直接中继 `task_plan` / `task_step` / `task_done` 事件。

**旧逻辑**（删除）:
```typescript
// 第391-412行
if (event.type === "tool_start" && taskSteps.length > 0) {
  const step = taskSteps.find((s) => s.status === "pending");
  if (step) { step.status = "running"; emit("task_step", ...); }
} else if (event.type === "tool_end" && taskSteps.length > 0) {
  const step = taskSteps.find((s) => s.status === "running");
  if (step) { step.status = "completed"; emit("task_step", ...); }
}
```

**新逻辑**（替换）:
```typescript
// 直接透传 AgentLoop 的 task 事件
if (event.type === 'task_plan' || event.type === 'task_step' || event.type === 'task_done') {
  // 持久化到 SQLite
  await persistTaskEvent(sessionId, event);
  // 转发到 WebSocket
  this.emit("agentEvent", sessionId, {
    type: event.type, ...event
  } as WSMessage);
  continue;
}
```

---

## 五、持久化层设计

### 5.1 TaskStore (扩展 SessionManager)

在 `session-manager.ts` 中扩展方法，复用同一 `sessions.db` 连接：

```typescript
// session-manager.ts 新增方法

/**
 * 保存任务计划到 SQLite
 */
saveTaskPlan(plan: {
  id: string;
  sessionId: string;
  userMessage: string;
  goal: string;
  scope: string;
  constraints: string[];
  steps: TaskStepItem[];
  status: string;
  currentStepIndex: number;
  totalComplexity?: number;
  estimatedDuration?: string;
  startedAt?: string;
  completedAt?: string;
}): void;

/**
 * 更新步骤状态
 */
updateTaskStep(
  planId: string,
  stepId: string,
  updates: {
    status?: string;
    toolCalls?: ToolCallRecord[];
    resultSummary?: string;
    errorMessage?: string;
    startedAt?: string;
    completedAt?: string;
  }
): void;

/**
 * 更新计划整体状态
 */
updateTaskPlan(planId: string, updates: {
  status?: string;
  currentStepIndex?: number;
  completedAt?: string;
}): void;

/**
 * 获取会话的全部历史任务计划（按时间倒序）
 */
listTaskPlans(sessionId: string): TaskPlanRecord[];

/**
 * 获取指定计划的全部步骤详情
 */
getTaskPlanDetail(planId: string): {
  plan: TaskPlanRecord;
  steps: TaskStepRecord[];
};

/**
 * 删除会话下所有任务计划（级联删除步骤）
 */
deleteSessionTasks(sessionId: string): void;
```

### 5.2 持久化时机

| 事件 | 持久化操作 |
|------|-----------|
| `task_plan` yield | `saveTaskPlan()` — INSERT task_plans + batch INSERT task_steps |
| `task_step` (running) | `updateTaskPlan(currentStepIndex)` + `updateTaskStep(status='running', startedAt)` |
| `tool_start` (在步骤内) | 追加到内存缓冲区，不立即写库 |
| `tool_end` (在步骤内) | 追加到内存缓冲区，步骤完成时批量 flush |
| `task_step` (completed/failed) | `updateTaskStep(status, resultSummary)` + batch INSERT task_tool_calls (从缓冲区 flush) |
| `task_pause` | `updateTaskPlan(status='paused')` + `updateTaskStep(status='failed')` |
| `task_done` | `updateTaskPlan(status='completed', completedAt)` |

**批量 flush**：`task_tool_calls` 使用 SQLite 事务批量插入，100 条/批。避免步骤内逐条 INSERT 造成大量 I/O。步骤失败时不 flush（保留工具调用记录用于调试）。

---

## 六、前端增强

### 6.1 TaskStore 扩展

```typescript
// stores/task.ts

export interface TaskStepItem {
  id: string;
  title: string;
  description: string;
  status: "pending" | "running" | "completed" | "failed" | "skipped";
  safety: string;
  complexity: string;
  toolCalls: ToolCallRecord[];     // 新增: 子工具调用记录
  resultSummary: string;           // 新增: 步骤结果摘要
  errorMessage: string;            // 新增: 错误信息
}

// 新增计算属性
const overallProgress = computed(() => {
  if (steps.value.length === 0) return 0;
  const done = steps.value.filter(s =>
    s.status === 'completed' || s.status === 'failed' || s.status === 'skipped'
  ).length;
  return Math.round((done / steps.value.length) * 100);
});

const currentStepId = computed(() => {
  const running = steps.value.find(s => s.status === 'running');
  return running?.id || null;
});

const isRunning = computed(() =>
  steps.value.some(s => s.status === 'running')
);

// 新增方法
function getStepToolCalls(stepId: string): ToolCallRecord[];

function expandStep(stepId: string): void;     // 展开步骤查看子工具调用

function collapseAll(): void;

function restartFailedStep(stepId: string): void;
```

### 6.2 TaskPanel UI 增强

| 组件 | 现状 | 目标 |
|------|------|------|
| 进度条 | 无 | `overallProgress` 进度条 + "步骤 2/5" 文本 |
| 步骤详情展开 | 不支持 | 点击步骤展开，显示子工具调用列表（请求+响应） |
| 当前步骤高亮 | 无 | `currentStepId` 匹配高亮 + 旋转 spinner |
| 失败步骤 | 只显示红叉 | 加 retry / skip 按钮 |
| 预估时间 | 无 | `estimatedDuration` 显示 |
| 历史记录列表 | 无 | 列出该会话所有历史 task_plan（时间倒序，可展开查看详情） |

### 6.3 Web useAgent 事件处理

在 `useAgent.ts` 中新增/补全以下 WS 事件处理：

```typescript
case "task_plan":
  taskStore.setSteps(msg.steps);
  taskStore.setPlanId(msg.planId);
  break;

case "task_step":
  taskStore.updateStep(msg.stepId, msg.status, msg.detail, msg.result);
  break;

case "task_done":
  taskStore.markAllCompleted();
  break;
```

### 6.4 Desktop useAgent 补齐

桌面端 `useAgent.ts` 目前完全没有 task 事件处理。需增加：
- 导入 `useTaskStore`
- 处理 `task_plan` / `task_step` / `task_done` 事件
- 增加 `pendingApproval` 用于展开查看步骤详情

### 6.5 CLI 支持

`chat-loop.ts` 中增加 task 事件的终端输出：

```typescript
case 'task_plan':
  displayTaskPlan(event.steps);  // 打印步骤列表
  break;
case 'task_step':
  updateTaskProgress(event);     // 更新终端进度条
  break;
case 'task_done':
  displayTaskSummary();          // 打印完成摘要
  break;
```

输出示例：
```
[步骤 2/5] 查找 SQLite 相关文件    ✓ 完成
[步骤 3/5] 分析 SQL schema        ⟳ 运行中...
```

---

## 七、实施计划

### Phase 1 — 核心桥接 (P0)

| # | 任务 | 涉及文件 |
|---|------|---------|
| 1 | 扩展 `AgentEvent` 联合类型：添加 `task_plan`/`task_step`/`task_done` | `index.ts` |
| 2 | SQLite 建表：`task_plans` + `task_steps` | `session-manager.ts` (TS) + `SessionManager.java` (Java) |
| 3 | SessionManager 扩展：`saveTaskPlan`/`updateTaskStep`/`listTaskPlans`/`getTaskPlanDetail` | `session-manager.ts` |
| 4 | AgentLoop 新增 `executePlan()` 方法 | `agent-loop.ts` |
| 5 | agent-service.ts：移除旧 hack，对接 `executePlan()` + 事件透传 + 持久化 | `agent-service.ts` |

### Phase 2 — UI 增强 (P1)

| # | 任务 | 涉及文件 |
|---|------|---------|
| 6 | TaskStore 扩展：`overallProgress`/`currentStepId`/`isRunning` + `ToolCallRecord` 类型 | `stores/task.ts` |
| 7 | TaskPanel：进度条 + 步骤展开（子工具调用详情） + 失败retry/skip | `TaskPanel.vue` |
| 8 | Web useAgent：补全 task 事件处理 + 历史记录加载 | `useAgent.ts` (web) |

### Phase 3 — 多端补齐 (P2)

| # | 任务 | 涉及文件 |
|---|------|---------|
| 9 | Desktop useAgent：添加 TaskStore + task 事件处理 | `useAgent.ts` (desktop) |
| 10 | CLI：终端任务进度展示 + 步骤状态更新 | `chat-loop.ts` (CLI) |

### Phase 4 — 高级特性 (P3)

| # | 任务 | 涉及文件 |
|---|------|---------|
| 11 | 计划确认交互：UI 展示计划 → 用户修改/确认 → 开始执行 | `useAgent.ts`, `agent-service.ts` |
| 12 | 激活 `AutoConfirmGate`：按步骤安全等级决定是否自动确认 | `auto-confirm-gate.ts`, `agent-service.ts` |
| 13 | 激活 `Evaluator`：步骤完成后评估 → 建议下一步/重试 | `evaluator.ts`, `agent-loop.ts` |
| 14 | 任务面板增加 `task_tool_calls` 统计（最常用工具、平均耗时） | `TaskPanel.vue`, `task_tool_calls` 表 |

---

## 八、数据流示意

```
┌──────────┐     ┌──────────────┐     ┌──────────────┐     ┌──────────┐
│ 用户输入  │────▶│ IntentAnalyzer│────▶│  TaskPlanner  │────▶│ TaskPlan │
│          │     │  .analyze()  │     │   .plan()    │     │ (steps)  │
└──────────┘     └──────────────┘     └──────────────┘     └─────┬────┘
                                                                  │
                    ┌─────────────────────────────────────────────┘
                    ▼
          ┌─────────────────────┐
          │  AgentLoop          │
          │  .executePlan()     │
          │                     │
          │  yield task_plan ───┼───▶ UI 展示计划
          │                     │
          │  for each step:     │
          │    ├─ yield task_step(running) ─▶ UI 高亮当前步骤  ──▶ SQLite persist
          │    ├─ run ReAct     │
          │    │   ├─ tool_start ─▶ UI 展示工具调用
          │    │   ├─ tool_end   ─▶ UI 展示工具结果
          │    │   └─ text       ─▶ UI 展示LLM输出
          │    └─ yield task_step(completed) ─▶ UI 标记完成    ──▶ SQLite persist
          │                     │
          │  yield task_done ───┼───▶ UI 全部完成              ──▶ SQLite persist
          └─────────────────────┘
```

---

## 九、用户反馈确认事项

| # | 事项 | 用户决定 | 设计中体现位置 |
|---|------|:---:|------|
| 1 | 计划生成后需用户确认/修改再执行 | **是** | §四.3 plan_cancel→executePlan，§七 Phase 3 #11 |
| 2 | 失败处理：同方式重试3次→换方式1次→仍失败→暂停告知用户 | **是** | §四.2 executePlan() 三阶段重试逻辑 + task_pause 事件 |
| 3 | 步骤依赖：有些需要，有些不需要 | **两者都支持** | task_steps.dependencies_json 可选字段，为空=无依赖 |
| 4 | tool_calls 需独立表支持后期分析 | **独立表** | §三 task_tool_calls 独立表 + 4个索引 + 批量flush策略 |
| 5 | CLI/Desktop 都需任务进度 | **都需要** | §六.4 Desktop + §六.5 CLI，Phase 3 |
