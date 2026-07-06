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
| task_plans | saveTaskPlan (L362-378) / updateTaskPlan (L401-413) | 0 |
| task_steps | saveTaskSteps (L380-399) / updateTaskStep (L415-430) | 0 |
| task_tool_calls | batchInsertToolCalls (L432-448) | 0 |

**修改文件**: `packages/web/server/src/services/agent-service.ts`

#### 6.1 注入 SessionManager

```typescript
import { SessionManager } from '@ai-tool/core';

// 在 AgentService 类中
private sessionMgr: SessionManager;

constructor() {
  this.sessionMgr = new SessionManager();
}
```

#### 6.2 消息持久化

在 `runAgent` 中每次 `addMessage` 后追加：

```typescript
private persistMessages(sessionId: string, messages: ChatMessage[]): void {
  try {
    const sessionMeta = this.sessions.get(sessionId);
    this.sessionMgr.saveSession(
      sessionId,
      sessionMeta?.name || 'Untitled',
      messages.map(m => ({ role: m.role, content: m.content })),
      sessionMeta?.projectPath || '',
      sessionMeta?.model || '',
    );
  } catch (e) { console.warn('persistMessages failed:', e); }
}
```

#### 6.3 task_plan 事件写入

```typescript
case 'task_plan': {
  const plan = event.data as TaskPlanData;
  try {
    this.sessionMgr.saveTaskPlan({
      id: plan.id, sessionId, userMessage: this.lastUserMessage || '',
      goal: plan.goal || '', scope: plan.scope || 'auto',
      constraints: plan.constraints || [],
      stepsCount: plan.steps?.length || 0, status: 'running',
    });
    this.sessionMgr.saveTaskSteps(plan.id, plan.steps.map((s: any) => ({
      id: s.id, index: s.index, title: s.title, description: s.description || '',
      safety: s.safety || 'safe', complexity: s.complexity || 'simple',
      dependencies: s.dependencies || [],
    })));
  } catch (e) { console.warn('saveTaskPlan failed:', e); }
  break;
}
```

#### 6.4 task_step 事件写入

```typescript
case 'task_step': {
  const step = event.data as { id: string; planId: string; status: string; resultSummary?: string; index?: number };
  try {
    this.sessionMgr.updateTaskStep(step.id, {
      status: step.status,
      resultSummary: step.resultSummary,
      startedAt: step.status === 'running' ? new Date().toISOString() : undefined,
      completedAt: (step.status === 'completed' || step.status === 'failed') ? new Date().toISOString() : undefined,
    });
    if (step.index !== undefined) {
      this.sessionMgr.updateTaskPlan(step.planId, { currentStepIndex: step.index });
    }
  } catch (e) { console.warn('updateTaskStep failed:', e); }
  break;
}
```

#### 6.5 task_done 事件写入

```typescript
case 'task_done': {
  const result = event.data as { planId: string; success: boolean };
  try {
    this.sessionMgr.updateTaskPlan(result.planId, {
      status: result.success ? 'completed' : 'failed',
      completedAt: new Date().toISOString(),
    });
  } catch (e) { console.warn('updateTaskPlan failed:', e); }
  break;
}
```

#### 6.6 会话历史加载

在 `App.vue` 或 `useAgent.ts` 初始化时调用 loadSession:

```typescript
// agent-service.ts 新增方法
loadHistory(sessionId: string): ChatMessage[] {
  const msgRecords = this.sessionMgr.loadSession(sessionId);
  return msgRecords.map((m, i) => ({
    id: `history-${i}-${Date.now()}`,
    role: m.role as ChatMessage['role'],
    content: typeof m.content === 'string' ? m.content : JSON.stringify(m.content),
    timestamp: Date.now(),
  }));
}
```

#### 6.7 工作空间选择持久化

用户选择的工作空间路径通过 `saveSession` 的 `projectPath` 参数写入 `conversations.project_path` 字段（已在 saveSession 方法中支持）。

### 7. RAG 会话记忆索引 (R4 — P2)

在 `task_done` 时对会话消息进行 RAG 索引：
```typescript
// agent-service.ts, task_done 处理后
if (this.ragService && this.ragService.isInitialized()) {
  try {
    const messages = this.getMessages(sessionId);
    const conversationText = messages.map(m => `[${m.role}] ${m.content}`).join('\n');
    await this.ragService.indexConversation(sessionId, conversationText);
  } catch { /* indexing is best-effort */ }
}
```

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
