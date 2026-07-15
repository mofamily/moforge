> [历史归档 2026-07-15 归入 docs/design/历史方案] 本文件由另一 agent（monkeycode）编写，主题已被现役文档取代 —— 任务执行部分见 docs/design/task-step-execution/design.md；上下文与记忆部分见 docs/design/zvec-rag-integration/ 与会话记忆实现。仅作设计演进留档，请勿作为最新实现依据。

# 智能体上下文管理与任务执行 -- 最终实施方案

## 已确认决策

| # | 决策点 | 选择 |
|---|--------|------|
| 1 | 历史上下文注入策略 | B - 语义检索(RAG) + 最近 N 轮 |
| 2 | 话题检测与分组 | B - Embedding 相似度自动检测 |
| 3 | 长对话摘要策略 | B - 按话题自动摘要 |
| 4 | Token 预算分配 | B - 动态自适应分配 |
| 5 | UI 交互反馈 | A+B+C - 侧栏话题列表 + 上下文提示标签 + 顶部话题标签栏 |
| 6 | 任务执行模式 | 全局可切换，两种模式共享理解-拆解-执行-评估流程，差异在确认节点 |
| 6a | 执行后继续触发 | 自动评估追问 + 手动触发，都支持 |
| 6b | 执行中断 | 用户可任意步骤中断/跳过/重新规划 |
| 6c | 自动确认粒度 | 安全操作自动(读/搜索) + 按复杂度判断(3+步或关键文件需确认) |

---

## 全局配置

```typescript
interface ExecutionConfig {
  mode: 'direct' | 'plan';          // 直接干 | 先计划
  autoConfirm: {
    safeOperations: boolean;        // 只读操作自动确认 (默认 true)
    destructiveOperations: boolean; // 删除/覆盖系统文件自动确认 (默认 false)
    complexityThreshold: number;    // 超过N步子任务触发确认 (默认 3)
  };
  interrupt: {
    enabled: boolean;               // 允许用户中断 (默认 true)
    atAnyStep: boolean;             // 任意步骤 (默认 true)
  };
  evaluate: {
    autoSuggest: boolean;           // 执行完后自动追问 (默认 true)
    maxIterations: number;          // 最大自动迭代次数 (默认 3)
  };
}
```

---

## 整体数据流

### 模式 A: 直接干 (Direct Mode)

```
用户发送消息
    │
    ▼
┌──────────────────────────────────────────────────┐
│ Phase 0: 上下文装配 (ContextComposer)             │
│   话题检测 → 记忆检索 → 组装上下文                 │
└─────────────────────────┬────────────────────────┘
                          │
                          ▼
┌──────────────────────────────────────────────────┐
│ Phase 1: 意图理解 (IntentAnalyzer)                │
│   LLM 分析用户消息: 想做什么? 涉及哪些文件? 风险? │
│   输出: TaskIntent { goal, scope, risks }        │
└─────────────────────────┬────────────────────────┘
                          │
                          ▼
┌──────────────────────────────────────────────────┐
│ Phase 2: 任务拆解 (TaskPlanner)                   │
│   LLM 拆解为有序子任务列表                         │
│   每个子任务标记: 安全等级, 预估步骤数, 依赖关系    │
│   输出: TaskPlan { steps[], totalComplexity }     │
└─────────────────────────┬────────────────────────┘
                          │
                          ▼
┌──────────────────────────────────────────────────┐
│ Phase 3: 自动确认检查 (AutoConfirmGate)           │
│   遍历 steps[], 判断每个步骤:                     │
│   · 安全操作(读/搜索) → 直接执行                   │
│   · 删除/覆盖操作 → 需用户确认                     │
│   · 复杂度 > 阈值 → 需用户确认                     │
│   · 其他 → 直接执行                               │
│   如需确认 → 暂停, 展示确认提示                    │
└─────────────────────────┬────────────────────────┘
                          │
                          ▼
┌──────────────────────────────────────────────────┐
│ Phase 4: 逐步执行 (StepExecutor)                  │
│   for each step:                                 │
│     标记 in_progress → UI 更新进度                │
│     AgentLoop.run(step) → 流式输出                │
│     标记 completed/failed → UI 更新               │
│     用户可随时: 跳过/中止/重新规划                 │
└─────────────────────────┬────────────────────────┘
                          │
                          ▼
┌──────────────────────────────────────────────────┐
│ Phase 5: 执行评估 (Evaluator)                     │
│   所有步骤完成后:                                  │
│   · 汇总执行结果 (成功/失败/跳过)                  │
│   · 对比 TaskIntent 判断是否达到目标               │
│   · 如未达到 → 自动追问 "是否继续优化?"            │
│   · 如达到 → 输出总结                              │
│   · 用户可手动触发新一轮                           │
└──────────────────────────────────────────────────┘
```

### 模式 B: 先计划 (Plan Mode)

与 Direct Mode 差异仅在 Phase 2 和 Phase 3 之间插入确认节点:

```
Phase 2: 任务拆解 → 生成完整计划
    │
    ▼
┌──────────────────────────────────────────┐
│ [计划确认] 展示完整任务计划给用户           │
│ · 总步骤数 · 每个步骤的描述 · 预估影响     │
│ · 安全等级标记 (绿色/黄色/红色)            │
│                                            │
│ 用户可以:                                  │
│ · [确认执行] → 进入 Phase 3               │
│ · [修改计划] → 调整步骤后重新展示          │
│ · [取消] → 终止                            │
└──────────────────┬───────────────────────┘
                   │ 确认后
                   ▼
Phase 3-5: 同 Direct Mode
```

---

## 新增数据结构

### TaskIntent (意图)

```typescript
interface TaskIntent {
  goal: string;              // "读取 CSV 并输出为 JSON"
  scope: {
    files: string[];         // 涉及的文件路径
    operations: string[];    // 操作类型: read, write, delete, search, run
    riskLevel: 'low' | 'medium' | 'high';
  };
  constraints: string[];     // 约束条件: "不修改现有配置", "使用 Pandas"
  missingInfo: string[];     // 缺少的信息: "目标 CSV 文件路径未指定"
}
```

### TaskPlan (执行计划)

```typescript
interface TaskPlan {
  id: string;
  steps: TaskStep[];
  totalComplexity: number;   // 所有步骤复杂度之和
  estimatedDuration: string; // "约30秒"
}

interface TaskStep {
  id: string;
  index: number;
  description: string;       // "读取 src/data.csv 并分析结构"
  safety: {
    level: 'safe' | 'caution' | 'danger';  // 安全等级
    reason?: string;         // "将删除 node_modules 目录"
  };
  complexity: number;        // 预估子步骤数 (1-10)
  dependencies: number[];    // 依赖的 step index 列表
  status: 'pending' | 'in_progress' | 'completed' | 'failed' | 'skipped' | 'paused';
  requiresConfirm: boolean;  // 是否需要用户确认
}
```

### ExecutionResult (执行结果)

```typescript
interface ExecutionResult {
  planId: string;
  steps: TaskStep[];         // 含最终状态
  summary: {
    succeeded: number;
    failed: number;
    skipped: number;
    totalTime: number;       // ms
  };
  goalAchieved: boolean;
  suggestion?: string;       // "CSV 已成功转换，是否需要添加数据验证?"
}
```

### ExecutionEvent (执行事件, 流式推送到 UI)

```typescript
type ExecutionEvent =
  | { type: 'intent_analyzed'; intent: TaskIntent }
  | { type: 'plan_created'; plan: TaskPlan }
  | { type: 'confirm_required'; step: TaskStep; reason: string }
  | { type: 'step_started'; stepIndex: number }
  | { type: 'step_progress'; stepIndex: number; detail: string }
  | { type: 'step_completed'; stepIndex: number }
  | { type: 'step_failed'; stepIndex: number; error: string }
  | { type: 'execution_paused'; reason: string }
  | { type: 'execution_completed'; result: ExecutionResult }
  | { type: 'execution_interrupted'; by: 'user' };
```

---

## 核心组件

### 1. IntentAnalyzer (新增: `packages/core/src/planning/intent-analyzer.ts`)

```
IntentAnalyzer
├── analyze(message, contextMessages): Promise<TaskIntent>
│   ├── 调用 LLM 分析: 目标、范围、风险、约束、缺失信息
│   ├── 解析 LLM 输出为结构化 TaskIntent
│   └── 若发现缺失信息 → TaskIntent.missingInfo 非空 → UI 可追问
├── refineWithUserFeedback(intent, feedback): Promise<TaskIntent>
│   └── 用户补充信息后重新分析
```

### 2. TaskPlanner (新增: `packages/core/src/planning/task-planner.ts`)

```
TaskPlanner
├── plan(intent, contextConfig): Promise<TaskPlan>
│   ├── 调用 LLM 拆解为有序子任务
│   ├── 为每个子任务标记: 安全等级、复杂度、依赖
│   └── 输出 TaskPlan
├── modifyPlan(plan, userChanges): Promise<TaskPlan>
│   └── 用户修改后重新生成
```

### 3. AutoConfirmGate (新增: `packages/core/src/planning/auto-confirm-gate.ts`)

```
AutoConfirmGate
├── constructor(executionConfig)
├── check(step: TaskStep): ConfirmResult
│   ├── safety.level === 'safe' && config.autoConfirm.safeOps → auto
│   ├── safety.level === 'danger' && !config.autoConfirm.destructive → manual
│   ├── step.complexity > config.autoConfirm.complexityThreshold → manual
│   ├── 否则 → auto
│   └── 返回 { auto: boolean, reason?: string }
```

### 4. StepExecutor (新增: `packages/core/src/planning/step-executor.ts`)

```
StepExecutor
├── constructor(agentService, executionConfig)
├── execute(plan: TaskPlan): AsyncGenerator<ExecutionEvent>
│   ├── for each step in plan.steps:
│   │   ├── 检查 autoConfirmGate.check(step)
│   │   │   └── 如需确认 → yield confirm_required → 等待用户响应
│   │   ├── 如被中断 → yield execution_interrupted → 终止
│   │   ├── yield step_started
│   │   ├── 调用 AgentLoop 执行
│   │   ├── 监听流式输出 → yield step_progress
│   │   ├── 完成 → yield step_completed
│   │   └── 失败 → yield step_failed
│   └── 所有步骤完成 → yield execution_completed
├── skipStep(stepIndex): void
├── retryStep(stepIndex): void
└── abort(): void
```

### 5. Evaluator (新增: `packages/core/src/planning/evaluator.ts`)

```
Evaluator
├── evaluate(result, intent, executionConfig): Promise<EvaluationReport>
│   ├── 对比 TaskIntent.goal vs ExecutionResult
│   ├── 调用 LLM 判断目标达成度
│   ├── 如未达成 → 自动生成追问建议
│   └── 返回 { goalAchieved, suggestions[], needsIteration }
├── shouldContinue(report, iterationCount): boolean
│   └── 自动追问 + 迭代次数限制
```

---

## AgentLoop 改动

当前 AgentLoop.run() 是单步骤的 (一次 user 消息 → 一次 LLM 推理 → 工具调用 → 回复)。需要扩展为支持多步骤执行。

```typescript
// 原有接口保留 (兼容简单场景)
async *run(userMessage: string): AsyncGenerator<AgentEvent>

// 新增: 接受计划步骤的执行
async *runStep(step: TaskStep, contextMessages: Message[]): AsyncGenerator<AgentEvent>

// 新增: 允许外部注入上下文 (不再从 this.messages 取)
setContext(messages: Message[]): void
```

---

## UI 组件

### 1. ExecutionPanel (新增: `packages/web/src/components/ExecutionPanel.vue`)

替换或扩展 ChatPanel 顶部，展示当前执行状态。

```
┌──────────────────────────────────────────────────────────┐
│ [意图] 读取 CSV → JSON                            [自动]  │
│ [计划] 3 步 · 预计30秒 · 安全等级: 低                    │
│                                                          │
│ ✓ 读取 src/data.csv              已完成 (1.2s)           │
│ ● 转换为 JSON 格式                进行中...              │
│ ○ 写入 output/data.json           待执行                 │
│                                                          │
│ [跳过] [中止] [重新规划]                                  │
└──────────────────────────────────────────────────────────┘
```

### 2. ConfirmDialog (新增: `packages/web/src/components/ConfirmDialog.vue`)

当 AutoConfirmGate 判断需要确认时弹出。

```
┌─────────────────────────────────────────┐
│  需要确认                                │
│                                         │
│  即将删除 /etc/config/app.json          │
│  此操作不可撤销                          │
│                                         │
│  安全等级: 危险 (红色)                    │
│                                         │
│  [跳过此步]  [确认执行]  [中止全部]       │
└─────────────────────────────────────────┘
```

### 3. PlanPreview (新增: `packages/web/src/components/PlanPreview.vue`)

Plan 模式下展示完整计划供用户审阅。

```
┌─────────────────────────────────────────┐
│  执行计划 (3 步)                         │
│                                         │
│  1. 读取 src/data.csv 分析结构  [安全]   │
│  2. 转换为 JSON 格式           [安全]   │
│  3. 写入 output/data.json      [安全]   │
│                                         │
│  预计耗时: 30秒                          │
│  影响范围: src/ output/                 │
│                                         │
│  [修改] [确认执行] [取消]                │
└─────────────────────────────────────────┘
```

---

## 后端端点

```
# 任务执行相关
POST /api/task/analyze        # 分析意图 → TaskIntent
POST /api/task/plan           # 生成计划 → TaskPlan
POST /api/task/execute        # 逐步执行 → SSE/WS 流式推送 ExecutionEvent
POST /api/task/confirm        # 用户对确认步骤的响应 { accept | skip | abort }
POST /api/task/interrupt      # 中断当前执行
PUT  /api/task/plan/modify    # 修改计划步骤

# 配置相关
GET  /api/config/execution    # 获取执行模式配置
PUT  /api/config/execution    # 更新执行模式配置
```

---

## WebSocket 协议扩展

在现有 WS 协议基础上增加事件类型:

```typescript
type WSMessage =
  | { type: 'text' | 'tool_start' | 'tool_end' | 'error' | 'done' | 'connected' }
  // 新增:
  | { type: 'intent_analyzed'; intent: TaskIntent }
  | { type: 'plan_created'; plan: TaskPlan }
  | { type: 'confirm_required'; stepIndex: number; reason: string; safety: string }
  | { type: 'step_started'; stepIndex: number }
  | { type: 'step_completed'; stepIndex: number; summary: string }
  | { type: 'step_failed'; stepIndex: number; error: string }
  | { type: 'execution_completed'; result: ExecutionResult }
  | { type: 'execution_suggestion'; message: string }; // 自动追问
```

---

## 新增文件清单

```
packages/core/src/planning/
  intent-analyzer.ts
  task-planner.ts
  auto-confirm-gate.ts
  step-executor.ts
  evaluator.ts

packages/web/src/components/
  ExecutionPanel.vue
  ConfirmDialog.vue
  PlanPreview.vue

packages/web/server/src/routes/
  task.ts          (新增路由)
```

---

## 修改文件清单

```
packages/core/src/agent/agent-loop.ts          -- 新增 runStep(), setContext()
packages/web/server/src/services/agent-service.ts -- 管理 StepExecutor
packages/web/server/src/index.ts               -- 注册 /api/task 路由
packages/web/src/App.vue                       -- 集成 ExecutionPanel, ConfirmDialog, PlanPreview
packages/web/src/components/ChatPanel.vue      -- 接入 ExecutionPanel 展示
packages/web/src/stores/settings.ts            -- 新增 ExecutionConfig 字段
packages/web/src/components/SettingsPanel.vue  -- 新增执行模式配置 UI
```

---

## 总预估工时

| 模块 | 内容 | 预估 |
|------|------|------|
| 上下文管理 (决策 1-5) | ContextComposer, TopicDetector, MemoryRetriever, ThreadManager | 6h |
| AgentLoop 改造 | 接入上下文编排 + 支持步骤执行 | 2h |
| 任务规划 (决策 6) | IntentAnalyzer, TaskPlanner, AutoConfirmGate | 4h |
| 任务执行 | StepExecutor, Evaluator, WebSocket 协议扩展 | 3h |
| UI 层 | ExecutionPanel, ConfirmDialog, PlanPreview, 布局集成 | 4h |
| 后端端点 | task.ts 路由 + config 扩展 | 1.5h |
| **合计** | | **20.5h** |
