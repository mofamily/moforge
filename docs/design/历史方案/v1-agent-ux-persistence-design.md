> [历史归档 2026-07-15 归入 docs/design/历史方案] 本文件由另一 agent（monkeycode）编写，主题已被现役文档取代 —— 持久化与计划确认部分见 docs/design/task-step-execution/；UX 部分见 docs/design/agent-ux-enhancements/（已归档）。仅作设计演进留档，请勿作为最新实现依据。

# Technical Design — V1 Agent UX & Persistence

Feature Name: v1-agent-ux-persistence
Updated: 2026-07-06

## Description

修复 V1 Web UI 的五个关键缺陷，覆盖对话区步骤分组、文件树实时刷新、左侧任务列表、数据持久化和计划确认阻塞。

## Architecture

```mermaid
graph TD
    A["User Input"] --> B["AgentService.runAgent()"]
    B --> C["IntentAnalyzer"]
    C --> D["TaskPlanner"]
    D --> E["AutoConfirmGate.checkAll(rawPlan.steps) — FIX: check raw TaskStep, not mapped PlanStep"]
    E -->|"pending > 0"| F["emit task_plan_confirm + await Promise"]
    F -->|"approved"| G["agent.executePlan()"]
    F -->|"rejected"| H["emit task_done(cancelled)"]
    E -->|"all auto"| G
    G --> I["runStepReAct per step"]
    I --> J["tool_start/tool_end — NOW WITH stepId"]
    J --> K["processAgentEvent"]
    K --> L["WS → useAgent.ts"]
    L --> M["ChatMessage.toolResults with stepId"]
    M --> N["MessageBubble: step-grouped tool-results"]
    L --> O["taskStore.updateStep + planStore.saveStep(DB)"]
    G --> P["task_done → planStore.savePlan(DB)"]
```

## Components and Interfaces

### 1. Fix AutoConfirmGate Type Mismatch (R5 — P0)

**File**: `packages/web/server/src/services/agent-service.ts`

**Current code** (L366-401):
```typescript
plan = { steps: rawPlan.steps.map(...) };  // 先映射
const gate = new AutoConfirmGate(execConfig);
const { pending } = gate.checkAll(plan.steps);  // 传入 PlanStep
```

**Fix**: 将 `gate.checkAll()` 移到映射之前：
```typescript
const gate = new AutoConfirmGate(execConfig);
const { confirmed, pending } = gate.checkAll(rawPlan.steps);  // 传入原始 TaskStep

// 标记 pending 步骤的 requiresConfirm
for (const step of pending) {
  step.requiresConfirm = true;
}

// 然后再映射为 PlanStep（带着 requiresConfirm 标记）
plan = {
  steps: rawPlan.steps.map((s: any) => ({
    ...safety: ..., complexity: ...,
    requiresConfirm: s.requiresConfirm || false,
  })),
};
```

**文件**: `packages/core/src/planning/auto-confirm-gate.ts`

**修复 check() 方法**: 确保接收 PlanStep 格式也能正确工作（双格式兼容）:
```typescript
check(step: any): { auto: boolean; reason?: string } {
  const safety = step.safety?.level || step.safety;
  const complexity = typeof step.complexity === 'number' ? step.complexity : 0;
  // ... rest of logic
}
```

### 2. Step-Differentiated Tool Results (R1 — P0)

**File**: `packages/web/src/stores/chat.ts`

修改 `ChatMessage` 接口和 `addToolResult` 方法：
```typescript
interface ChatMessage {
  // ... existing fields
  toolResults?: {
    name: string;
    stepId?: string;       // ADD
    stepTitle?: string;    // ADD
    stepIndex?: number;    // ADD
    result: { success: boolean; output?: string; error?: string };
  }[];
}

function addToolResult(msgId: string, name: string, result: any, stepInfo?: { stepId: string; stepTitle: string; stepIndex: number }) {
  const msg = messages.value.find(m => m.id === msgId);
  if (msg) {
    if (!msg.toolResults) msg.toolResults = [];
    msg.toolResults.push({ name, result, ...stepInfo });
  }
}
```

**File**: `packages/web/src/composables/useAgent.ts`

修改 `tool_end` 处理器，传入 stepId:
```typescript
case "tool_end":
  chatStore.addToolResult(assistantId, msg.toolName || "", msg.result, {
    stepId: msg.stepId,
    stepTitle: msg.stepTitle,
    stepIndex: msg.stepIndex,
  });
```

**File**: `packages/web/server/src/services/agent-service.ts`

processAgentEvent 中 tool_end 携带 step 上下文:
```typescript
if (event.type === "tool_end") {
  wsMsg.stepId = event.stepId;
  wsMsg.stepTitle = event.stepTitle;
  wsMsg.stepIndex = event.stepIndex;
}
```

**File**: `packages/web/src/components/MessageBubble.vue`

重构 tool-results 渲染，增加步骤分组：
```html
<div v-if="groupedResults.length" class="tool-results">
  <div v-for="(group, gIdx) in groupedResults" :key="gIdx" class="step-group">
    <div class="step-label" @click="toggleStep(gIdx)">
      {{ expandedSteps[gIdx] ? '▾' : '▸' }}
      步骤 {{ group.stepIndex + 1 }}: {{ group.stepTitle }}
    </div>
    <div v-show="expandedSteps[gIdx]" class="step-results">
      <div v-for="tr in group.results" class="tool-result-item">
        <div class="tr-header" @click="toggleTool(gIdx, trIdx)">
          <span class="tr-status">{{ tr.result.success ? 'OK' : 'X' }}</span>
          <span class="tr-name">{{ tr.name }}</span>
        </div>
        <div v-show="expandedTools[`${gIdx}-${trIdx}`]" class="tr-output">
          <pre>{{ formatResultOutput(tr.result.output) }}</pre>
        </div>
      </div>
    </div>
  </div>
</div>
```

分组逻辑 (computed):
```typescript
const groupedResults = computed(() => {
  const groups: { stepId: string; stepIndex: number; stepTitle: string; results: typeof msg.toolResults }[] = [];
  const noStep: typeof msg.toolResults = [];
  for (const tr of msg.toolResults || []) {
    if (tr.stepId) {
      let group = groups.find(g => g.stepId === tr.stepId);
      if (!group) {
        group = { stepId: tr.stepId, stepIndex: tr.stepIndex || 0, stepTitle: tr.stepTitle || '', results: [] };
        groups.push(group);
      }
      group.results.push(tr);
    } else {
      noStep.push(tr);
    }
  }
  return { groups, noStep };
});
```

### 3. Tool Result Expand/Collapse (R2 — P1)

**File**: `packages/web/src/components/MessageBubble.vue`

每个 tool-result-item 支持展开/收起：
```typescript
const expandedTools = reactive<Record<string, boolean>>({});

function toggleTool(groupIdx: number, toolIdx: number) {
  const key = `${groupIdx}-${toolIdx}`;
  expandedTools[key] = !expandedTools[key];
}
```

### 4. FileTree Refresh Verification (R2 — P1)

**验证** `useAgent.ts` 的 `file_changed` 和 `task_done` 处理已添加 `loadFileTree()`。确保：
- `tool_end` 时 file_changed 事件正常发送 (agent-service.ts:626-635)
- `MessageBubble` 中不显示 file_changed 事件内容

### 5. Left Sidebar: Task List + Session List (R3 — P1)

**方案**: V1 的 `App.vue` 参照 V2 `AppV2.vue`，在左侧侧边栏增加 TaskList 组件。

**File**: `packages/web/src/App.vue`

在侧边栏 `<FileTree />` 后添加：
```html
<div class="sidebar-section">
  <div class="section-header">任务</div>
  <TaskList />
</div>
<div class="sidebar-section">
  <div class="section-header">会话</div>
  <SessionList />
</div>
```

**依赖**: `TaskList.vue` 和 `SessionList.vue` 已存在，直接引用即可。

### 6. 持久化层 Wiring（R4 — P1）

**背景**: `SessionManager` (session-manager.ts:1-526) 已完整实现全部持久化方法，但 `agent-service.ts` 中**一行都没调用**。需要做的不是新增方法，而是**连线**。

**现状矩阵**:

| 表 | SessionManager 方法 | agent-service 调用次数 |
|---|---|---|
| conversations | saveSession (L186-229) | 0 |
| messages | saveSession (内嵌 INSERT, L210-226) | 0 |
| task_plans | saveTaskPlan (L362-378) / updateTaskPlan (L401-413) | 1 (agent-service.ts:575-594) |
| task_steps | saveTaskSteps (L380-399) / updateTaskStep (L415-430) | 1 (agent-service.ts:591-608) |
| task_tool_calls | batchInsertToolCalls (L432-448) | 0 |

**修改文件**: `packages/web/server/src/services/agent-service.ts`

#### 6.1 SessionManager 访问方式

实际实现通过 `getSessionMgr()` 懒加载方式访问，而非构造函数注入：

```typescript
// agent-service.ts:105-110
private getSessionMgr(): any {
  if (!this.sessionManager && getSessionManagerFn) {
    this.sessionManager = getSessionManagerFn();
  }
  return this.sessionManager;
}
```

#### 6.2 消息持久化（已实现）

实际实现采用三层写入策略：

```typescript
// 用户消息：runAgent 开始时一次性 INSERT
this.addMessage(sessionId, {
  id: crypto.randomUUID(),
  role: "user",
  content: messageText,
  timestamp: Date.now(),
});

// assistant 消息：先 INSERT 空行，流式输出期间 content 在内存累积
this.addMessage(sessionId, {
  id: assistantId,
  role: "assistant",
  content: "",
  timestamp: Date.now(),
});

// 工具消息：每次 tool_start 事件 INSERT 新行
this.addMessage(sessionId, {
  id: crypto.randomUUID(),
  role: "tool",
  content: `Tool: ${event.toolName}`,
  timestamp: Date.now(),
});

// assistant 最终状态：在 finally 块中统一 UPDATE
mgr.updateMessage(sessionId, assistantMsg.id, assistantMsg.content, assistantMsg.toolResults);
```

**关键设计**：assistant 消息在 messages 表中只有一行。流式输出期间 content 在内存中 `+=` 累积，`tool_end` 结果 push 到内存数组。Agent 循环完全结束后，在 `finally` 块中通过 `updateMessage()` 一次性写回 content + tool_results。避免每次 text chunk 都触发 DB 写操作。

**addMessage vs updateMessage 区别**：
- `addMessage`：全量 DELETE + INSERT 全部消息（用于新增消息行时）
- `updateMessage`：SQL `UPDATE` 单行（用于更新已有 assistant 消息的 content/tool_results，不触发全量重写）

#### 6.3 task_plan 事件写入（已实现）

```typescript
// agent-service.ts:577-594 — processAgentEvent 中
if (event.type === "task_plan") {
  if (event.steps && event.steps.length > 0) {
    const titles = new Map<string, string>();
    for (const s of event.steps) {
      titles.set(s.id, s.title || s.description || '');
    }
    this.sessionStepTitles.set(sessionId, titles);
  }
  mgr.saveTaskPlan({ id: event.planId, sessionId, ... });
  mgr.saveTaskSteps(event.planId, event.steps.map(...));
}

#### 6.4 task_step 事件写入（已实现）

通过 `processAgentEvent` → WS 转发到前端 `taskStore.updateStep()`。步骤状态由前端 taskStore 管理，持久化通过 task_plans/task_steps 表完成（6.3）。

#### 6.5 task_done 事件写入（已实现）

```typescript
// agent-service.ts:263-270 — useAgent.ts onEvent handler
case "task_done":
  chatStore.updateMessage(assistantId, { streaming: false });
  taskStore.setDone();
  projectStore.loadFileTree();
  break;
```

#### 6.6 会话历史加载（已实现）

```typescript
// agent-service.ts:112-127 — getMessages
async getMessages(sessionId: string): Promise<StoredMessage[]> {
  const raw = mgr.loadSession(sessionId);
  return raw.map((m: any) => ({
    id: m.id || crypto.randomUUID(),
    role: m.role as StoredMessage['role'],
    content: typeof m.content === 'string' ? m.content : JSON.stringify(m.content || ''),
    toolCalls: m.tool_calls || undefined,
    toolResults: m.toolResults || undefined,  // messages 表 tool_results 列
    timestamp: m.timestamp || Date.now(),
  }));
}
```

前端通过 `chatApi.getMessages(sessionId)` → `GET /api/chat/messages` 加载历史消息，`setMessages` 直接替换聊天数组。

#### 6.7 工作空间选择持久化（已实现）

通过 `sessionRouter.post("/")` 创建时传入 `projectPath`，写入 `conversations.project_path` 字段。

### 7. RAG 会话记忆索引 (R4 — P2)（已实现）

通过两条路径实现：

**路径 A**：`AgentLoop.indexTurnMemory()` — Agent 每轮回复完成后自动索引

```typescript
// agent-loop.ts:517-537
private async indexTurnMemory(assistantContent: string): Promise<void> {
  const turns: ConversationTurn[] = [
    { turnId: this.state.turns, role: 'user', content: this.lastUserMessage },
    { turnId: this.state.turns, role: 'assistant', content: assistantContent.slice(0, 2000) },
  ];
  await this.ragService.indexConversation(this.sessionId, turns);
}
```

**路径 B**：`PostProcessor.process()` — Web Server 侧对话后处理

```typescript
// post-processor.ts:28-43
const turns: ConversationTurn[] = [
  { turnId, role: 'user', content: userMessage },
  { turnId, role: 'assistant', content: assistantMessage.slice(0, 2000) },
];
this.ragService.indexConversation(sessionId, turns);
```

**zvec 存储内容**：向量嵌入 + 字段 `{ sessionId, turnId, role, timestamp, content }`。content 字段保存原文内容（前 2000 字符），供 `searchConversation` 检索后注入 LLM 上下文。

## Data Models

### ChatMessage (Updated)

```typescript
interface ChatMessage {
  id: string;
  role: "user" | "assistant" | "system" | "tool";
  content: string;
  toolResults?: {
    name: string;
    stepId?: string;       // NEW
    stepTitle?: string;    // NEW
    stepIndex?: number;    // NEW
    result: {
      success: boolean;
      output?: string;
      error?: string;
    };
  }[];
  timestamp: number;
  streaming?: boolean;
}
```

### SessionManager DB Operations (Verified)

所有方法已存在并通过参数验证，仅需连线调用。

| Method | Table | Signature | Status |
|--------|-------|-----------|--------|
| `saveSession(id, name, messages, projectPath?, model?)` | conversations + messages | INSERT OR REPLACE | Done |
| `loadSession(id)` | messages | SELECT → Message[] | Done |
| `listSessions()` | conversations | SELECT → SessionMeta[] | Done |
| `saveTaskPlan(plan)` | task_plans | INSERT | Done |
| `saveTaskSteps(planId, steps)` | task_steps | Transactional INSERT | Done |
| `updateTaskPlan(id, updates)` | task_plans | UPDATE by fields | Done |
| `updateTaskStep(id, updates)` | task_steps | UPDATE by fields | Done |
| `batchInsertToolCalls(calls)` | task_tool_calls | Transactional INSERT | Done (可选，非阻塞) |

## Correctness Properties

1. **AutoConfirmGate 类型安全**: 无论传入 TaskStep 还是 PlanStep 格式，check() 方法都能正确判定
2. **toolResults 步骤关联**: 所有通过 `addToolResult` 添加的记录均携带 stepId（plan 模式下）
3. **DB 写入幂等**: task_plans/task_steps 的 REPLACE 操作支持重复写入
4. **FileTree 刷新**: file_changed 事件后 forceLoadFileTree 确保 DOM 更新
5. **Confirmation 阻塞**: pendingPlanConfirmations 的 Promise.resolve 在 finally + cancelAgent 中双保险清理

## Error Handling

| Scenario | Handling |
|----------|----------|
| SessionManager saveTaskPlan 失败 | catch + console.warn, 不影响 Agent 执行 |
| RAG 索引失败 | catch + console.warn, 非阻塞 |
| file_changed 发送失败 | catch in agent-service emit, non-fatal |
| DB 连接失败 | graceful degradation, 数据仅存内存 |

## Test Strategy

1. **AutoConfirmGate 单元测试**: 分别测试 TaskStep 和 PlanStep 格式输入
2. **agent-service 集成测试**: 验证 plan 模式下 plan 确认阻塞
3. **useAgent 单元测试**: 验证 tool_end 携带 stepId
4. **SessionManager 集成测试**: 验证 task_plans/steps 写入和读取
