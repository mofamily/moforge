# 任务规划与执行：Agent 怎么把"大任务"拆成"小步骤"

> 适用读者：有 Java / Web 背景、但**没写过 Agent** 的开发者。
> 前置阅读：[agent-development.md](./agent-development.md)（先搞懂 ReAct 循环与 HITL 中断四件套）、[learning-guide.md](./learning-guide.md) 的 §2.3「Agent Loop」。
> 本文只讲**本项目"规划（Planning）"这条线是怎么落地的**——从一句话需求，到多步骤计划，再到逐步执行与失败兜底。所有结论均来自 `packages/core/src/planning/*` 与 `packages/web/server/src/services/agent-service.ts` 的真实代码。

---

## 1. 为什么需要"规划"这一层

一个 Agent 最朴素的形态是 ReAct 循环：用户说一句话 → LLM 调工具 → 看结果 → 再说一句话…… 但它有两个问题：

1. **复杂任务一步到不了**："给这个 Spring 项目加一个带 JWT 鉴权的登录接口" 至少要 看结构 → 建 DTO → 建 Controller → 建 Service → 加测试 五步，中间任何一步失败都要回退重来。
2. **没有计划就没法"逐步确认"**：危险动作（写文件、`rm -rf`、git push）必须在**每个步骤级别**让人确认，而不是一口气跑完。

所以本项目在 ReAct 之上叠了一层「规划」：先用 LLM 把任务拆成**带安全等级 / 复杂度 / 依赖的有序步骤树**，再逐个步骤跑子 ReAct。拆计划的职责由 `planning/` 下四个类承担：

| 组件 | 文件 | 职责（一句话） |
|------|------|------|
| `IntentAnalyzer` | `planning/intent-analyzer.ts` | 把用户话变成结构化意图 `TaskIntent`，并判定"要不要拆计划" |
| `TaskPlanner` | `planning/task-planner.ts` | 把意图变成多步骤计划 `TaskPlan`（嵌套树拍平） |
| `Evaluator` | `planning/evaluator.ts` | 一轮跑完后判定"目标达成了没"，给出续做建议 |
| `AutoConfirmGate` | `planning/auto-confirm-gate.ts` | 判定"某步骤执行前要不要让人确认"（HITL 安全门） |

> 💡 类比：IntentAnalyzer 像**需求评审**，TaskPlanner 像**技术方案拆 task**，AutoConfirmGate 像**上线前的审批流**，Evaluator 像**验收**。

整体数据流（先有整体感，后面逐段拆）：

```text
  用户消息
     │
     ▼
┌─────────────┐    TaskIntent       ┌──────────────┐  TaskPlan
│ IntentAnalyzer│ ───────────────▶ │ TaskPlanner  │ ──────────┐
│  analyze()    │   (requiresPlan?) │  plan()      │  (拍平树)   │
└─────────────┘                    └──────────────┘            │
     │                                                          ▼
     │  requiresPlan=false → 不进 plan，直接 agent.run()   ┌──────────────────┐
     │  requiresPlan=true  → agent.executePlan(plan)        │ AgentLoop         │
     ▼                                                      │  executePlan()    │
  经典问答/简单执行                                  ┌─────▶│ 每步:             │
  (agent.run)                                       │       │  AutoConfirmGate  │
                                                    │       │  → 中断确认        │
                                                    │       │  runStepReAct     │
                                                    │       │  → 失败重试        │
                                                    │       └────────┬─────────┘
                                                    │                │ 全步完成
                                                    │                ▼
                                                    │         ┌──────────────┐
                                                    └────────▶│ Evaluator     │
                                                              │ evaluate()    │
                                                              └──────────────┘
```

---

## 2. IntentAnalyzer：一句话 → 结构化意图

`IntentAnalyzer.analyze(message, contextMessages)` 返回 `TaskIntent`（`types/planning.ts:22`）。它优先用 LLM 输出 JSON，失败则回退关键词规则——**永远有意图可用**（失败安全）。

```ts
// planning/intent-analyzer.ts:27
async analyze(message, contextMessages?): Promise<TaskIntent> {
  // 仅取最近 4 条 user/assistant 作为上下文，控制 prompt 体积
  ...
  const jsonMatch = content.match(/\{[\s\S]*\}/);   // 从 LLM 流式输出里抠出 JSON
  if (jsonMatch) {
    return {
      goal: parsed.goal || message,
      scope: { files, operations, riskLevel },
      complexity: this.normalizeComplexity(parsed.complexity),
      // LLM 明确给出 requiresPlan 则采用；否则用启发式兜底
      requiresPlan: typeof parsed.requiresPlan === "boolean"
        ? parsed.requiresPlan
        : this.inferRequiresPlan(operations, parsed.complexity),
    };
  }
  return this.fallbackIntent(message);   // 关键词兜底
}
```

### 2.1 关键判定：requiresPlan 怎么来的

`requiresPlan` 是后续分流的"总开关"。它的判定依据是 **启发式 `inferRequiresPlan`**（`intent-analyzer.ts:96`）：

```ts
// planning/intent-analyzer.ts:96
private inferRequiresPlan(operations: string[], complexity?: string): boolean {
  if (complexity === "complex") return true;     // LLM 已标 complex → 必规划
  if (complexity === "simple") return false;     // 已标 simple → 不规划
  const worldChanging = [
    "write", "delete", "run", "install",
    "build", "modify", "create", "refactor",
  ];
  return operations.some((op) => worldChanging.includes(op.toLowerCase()));
}
```

要点（落到代码）：

- **"改变世界"的动作**（写/删/运行/安装/构建/修改/创建/重构）会被判定为需要计划。
- **纯读取 / 搜索 / 问询类**（`read` / `search`）不在此列，视为简单任务。
- LLM 若直接给了 `requiresPlan` 布尔字段就听 LLM 的，否则用上面这套关键词兜底——**避免 LLM 漏字段导致误判**（`intent-analyzer.ts:62` 注释明确写了这点）。
- 兜底 `fallbackIntent`（`intent-analyzer.ts:153`）按中英文动作词（创建/新建/运行/delete/run…）推断 operations，含 `delete` 直接判 `riskLevel: "high"`。

> ⚠️ 注意：IntentAnalyzer 只在**有 LLM Provider** 时才调用（`agent-service.ts:1016` 的 `if (IntentAnalyzer && TaskPlanner && provider)`）。没有 Provider 就跳过整个规划分支，直接走经典 `agent.run`。

---

## 3. TaskPlanner：意图 → 多步骤计划（含树拍平）

`TaskPlanner.plan(intent)` 返回 `TaskPlan`（`types/planning.ts:56`），核心是 `steps: TaskStep[]`。LLM 返回的可能带 `subSteps/children/steps` 嵌套结构，需要拍平。

### 3.1 拍平逻辑（重点）

`flattenSteps`（`task-planner.ts:127`）用递归 `walk` 遍历嵌套数组，**每个叶子步骤都分配全局扁平 `index`**，同时保留层级元数据 `depth / path / parentStepId`：

```ts
// planning/task-planner.ts:130
const walk = (items, depth, parentPath, parentId) => {
  (items || []).forEach((item, i) => {
    counter += 1;
    const path = parentPath ? `${parentPath}.${i + 1}` : `${i + 1}`; // 1 / 1.1 / 1.1.1
    const id = crypto.randomUUID();
    all.push({
      id,
      index: counter,                  // 全局自增，扁平顺序执行用
      description: item.description || `步骤 ${counter}`,
      safety: { level: this.normalizeSafety(item.safety) },
      complexity: Math.min(Math.max(item.complexity || 3, 1), 10),
      dependencies: item.dependencies || [],
      status: "pending",
      parentStepId: parentId ?? undefined,  // 树结构回放用
      depth,                                // 层级深度
      path,                                 // 编号路径
    });
    const children = item.subSteps || item.children || item.steps;
    if (Array.isArray(children) && children.length > 0) {
      walk(children, depth + 1, path, id);  // 递归子步骤
    }
  });
};
walk(parsed, 0, "", null);
```

为什么既要"扁平"又要"树"？

- **扁平 `index`**：`AgentLoop.executePlan` 是顺序遍历一维数组逐步跑（见 §6），实现简单、不踩递归坑。
- **`depth / path / parentStepId`**：前端 UI 和回放（`session-manager.getTaskStepsTree`）能按 `parentStepId` 把扁平数组重新组装成可折叠的树，UI 体验不丢。

> 🌳 一句话：存储与执行用**扁平数组**，展示用**树**——靠 `parentStepId` 这一个字段在两端来回映射，代码不重复。

`plan()` 里还有两个保底：

- LLM 吐了 `reasoning_content`（o1/R1/QwQ 类模型）会存进 `TaskPlan.reasoning` 当"深度思考"展示（`task-planner.ts:34`）。
- LLM 完全挂了 → `fallbackPlan`（`task-planner.ts:164`）把整个意图压成**单步计划**，永远有 plan 可用。

---

## 4. Evaluator：目标达成了没？

`Evaluator.evaluate(result, intent, iterationCount)`（`evaluator.ts:41`）借助 LLM 判断本轮执行是否达成目标，并产出续做建议。

```ts
// planning/evaluator.ts:67
const shouldAutoContinue =
  !goalAchieved &&
  suggestions.length > 0 &&
  iterationCount < this.maxAutoIterations &&   // 默认 3 次上限
  this.autoSuggestEnabled;                     // 默认 true
```

判定逻辑（落到代码）：

- LLM 返回 JSON 里的 `goalAchieved` / `suggestions` 为准；解析失败则回退 `result.goalAchieved` 且不续做（`evaluator.ts:79` 兜底）。
- **自动续做**四条件：未达成 + 有建议 + 未超 `maxAutoIterations`（默认 3）+ 开关开启。
- 在 Web 层 `task_done` 时才会真正调用（`agent-service.ts:1437`：`new Evaluator(provider, { maxAutoIterations: 3, autoSuggestEnabled: true })`），用它的结论决定最终的 `goalAchieved` 与改进建议清单。

> 🤖 类比：Evaluator 是"验收 + 复盘"，它说没达成且给了建议，Agent 才会自动再跑一轮，避免无脑死循环。

---

## 5. AutoConfirmGate：步骤级"要不要让人确认"

`AutoConfirmGate` 是 HITL 安全门，决策顺序在 `check()`（`auto-confirm-gate.ts:56`）：

```ts
// planning/auto-confirm-gate.ts:56
check(step: TaskStep): { auto: boolean; reason?: string } {
  if (this.config.mode === "plan") return { auto: false, reason: "计划模式，需要确认所有步骤" };
  const safetyLevel = this.getSafetyLevel(step.safety);
  if (safetyLevel === "danger" && !this.config.autoConfirm.destructiveOperations)
    return { auto: false, reason: `危险操作: ...` };          // 硬底线
  if (this.getComplexityValue(step) > this.config.autoConfirm.complexityThreshold)
    return { auto: false, reason: `复杂度 ... 超过阈值 ...` }; // 超阈值
  if (safetyLevel === "safe" && this.config.autoConfirm.safeOperations)
    return { auto: true };                                  // 安全 + 已开免确认
  return { auto: true };                                     // 默认放行
}
```

但**计划任务真正用的是 `shouldInterruptPlanStep`**（`auto-confirm-gate.ts:100`），它叠加了 `supervision` 监督策略：

| supervision | 行为 |
|------|------|
| `step`（默认） | 每个步骤都发 interrupt 让人确认 |
| `full` | 每个步骤 + 工具级逐个确认 |
| `risky-only` | 仅 `risky` / `dangerous` 步骤中断，`safe` 自动执行 |
| （兜底） | 仅 `dangerous` 中断 |

```ts
// planning/auto-confirm-gate.ts:105
if (level === "dangerous" && !this.config.autoConfirm.destructiveOperations) {
  return true;   // 硬底线 CONFIRM：危险操作永远中断，不受信任缓存放行
}
if (sup === "step" || sup === "full") return true;  // 每步确认
if (sup === "risky-only") return level === "dangerous" || level === "risky";
return level === "dangerous";
```

> 🛡️ 记住：在 `executePlan` 里，第一个步骤的 interrupt 同时**承担"计划级确认"**（替代已移除的 Web 前置 `task_plan_confirm` 门），用户点确认/拒绝会回流 LLM 重新推理。

---

## 6. 分流逻辑（重点）：guardedRun 的三路判定

`AgentService.guardedRun`（`agent-service.ts:782`）是 Web 层决定"走哪条路"的入口。它用**两个维度**组合出三路（注释见 `agent-service.ts:1008`）：

| 维度 | 判定 | 来源 |
|------|------|------|
| 维度1：是否执行（有动作意图） | `hasActionIntent(message)` | `agent-service.ts:253` |
| 维度2：是否规划（复杂任务） | `intent.requiresPlan` | `agent-service.ts:1033` |

三路分流（落到代码 `agent-service.ts:1032-1134`）：

```ts
// agent-service.ts:1032
shouldExecute = hasActionIntent(message);   // 维度1
needsPlan = !!intent.requiresPlan;          // 维度2

if (shouldExecute && needsPlan) {
  // 有动作 + 复杂 → 建多步 plan，走 executePlan
  const planner = new TaskPlanner(provider);
  rawPlan = await planner.plan(intent);
  ...
  useExecutePlan = true;
}
isSimpleTask = shouldExecute && !needsPlan;  // 有动作 + 简单
```

最终在 `agent-service.ts:1137` 决定走哪条：

```ts
// agent-service.ts:1137
if (useExecutePlan && plan) {
  for await (const event of agent.executePlan(message, plan)) { ... }
} else {
  for await (const event of agent.run(message)) { ... }   // 经典对话 / 简单执行
  if (isSimpleTask) this.emit("agentEvent", { type: "task_simple", ... });
}
```

三路汇总：

```text
用户消息
   │
   ├─ 纯问答/闲聊 (shouldExecute=false)
   │      └─▶ agent.run(message)           纯 LLM 答，不建 plan，不调工具
   │
   ├─ 有动作 + 简单 (shouldExecute=true, needsPlan=false)
   │      └─▶ agent.run(message)           带工具直接干，不建 plan（缓解"一步卡三步"）
   │           └─ 完成补发 task_simple 事件
   │
   └─ 有动作 + 复杂 (shouldExecute=true, needsPlan=true)
          └─▶ TaskPlanner.plan → executePlan(message, plan)
               每步: AutoConfirmGate 判定 → 中断确认 → runStepReAct → 失败重试
```

> 💡 `hasActionIntent`（`agent-service.ts:253`）的正则覆盖了 创建/新建/运行/执行/安装/部署/修改/删除/查看/搜索… 等中文与英文动作词；纯"什么是/解释一下/你知道"这类被 `isPureKnowledgeQuery` 识别为知识问答，直接走 `agent.run` 的 LLM 答。

> 🔧 工程细节：规划阶段（analyze + plan 两次 LLM 调用）用 `setInterval` 每 5s 发一次 `heartbeat`，并在 `finally` 里 `clearInterval`（`agent-service.ts:1019-1133`），避免对话区长时间空白。生成的 plan 在确认前就 `saveTaskPlan` 持久化，刷新历史也能看到。

---

## 7. 失败处理：executePlan 内的重试与兜底

`AgentLoop.executePlan`（`agent-loop.ts:1422`）逐步跑子 ReAct（`runStepReAct`）。某步失败时不是直接放弃，而是**两阶段重试**（`agent-loop.ts:1427-1429` 常量）：

```ts
// agent-loop.ts:1427
const maxStepTurns = 8;
const maxRetries = 3;             // 同方式重试 3 次
const maxAlternativeRetries = 1;  // 换方式重试 1 次
```

**Phase 1 — 同方式重试**（`agent-loop.ts:1572`）：同一思路再试最多 3 次，每次失败都把 `messages` 切片回滚到步骤开始前（`agent-loop.ts:1609` `this.messages = this.messages.slice(0, msgCountBefore)`），不让失败污染上下文。

**Phase 2 — 换方式重试**（`agent-loop.ts:1625`）：若 3 次都挂，`runStepReAct(..., useAlternative=true)` 让 LLM 换工具/换思路再试 1 次（同一个 `maxAlternativeRetries` 循环）。

**Phase 3 — 彻底失败兜底**（`agent-loop.ts:1671`）：同方式 3 次 + 换方式 1 次全失败，该步标 `failed`，并把**尚未执行的剩余步骤**作为"调整后计划"下发两个事件：

```ts
// agent-loop.ts:1687
yield { type: "plan_resplit", planId, reason: "步骤失败后已重新评估剩余步骤", steps: remainingSteps... };
// agent-loop.ts:1705
yield { type: "task_pause", planId, stepId, reason: "step_failed_exhausted", message: lastError };
```

`plan_resplit` 让前端刷新任务面板（合并剩余步骤），`task_pause` 把控制权交回用户。同时把后续步骤全部标 `skipped`。

> 🔁 一句话记忆：**同方式×3 → 换方式×1 → 还不行就 `plan_resplit` + `task_pause`，绝不 silently 卡死**。

> 🛑 取消优先：任何阶段检测到 `this.aborted`（用户取消）都立即 `return`，不会把取消误判为成功，也不会"换方式"续跑已取消的计划（`agent-loop.ts:1574` / `1626`）。

---

## 8. 关键源码地图

**规划核心（TypeScript）**：
- `packages/core/src/planning/intent-analyzer.ts` —— `analyze()` 出 `TaskIntent`，`inferRequiresPlan` 启发式判定是否规划（`:96`）
- `packages/core/src/planning/task-planner.ts` —— `plan()` 出 `TaskPlan`，`flattenSteps` 嵌套树拍平（`:127`）
- `packages/core/src/planning/evaluator.ts` —— `evaluate()` 目标达成判定与自动续做建议（`:41`）
- `packages/core/src/planning/auto-confirm-gate.ts` —— `check` / `shouldInterruptPlanStep` 步骤级 HITL 安全门（`:56` / `:100`）
- `packages/core/src/types/planning.ts` —— `TaskIntent` / `TaskStep` / `TaskPlan` / `ExecutionConfig` 类型定义
- `packages/core/src/types/agent.ts` —— `ExecutionPlan` / `PlanStep`（executePlan 实际消费的类型，safety 为 `safe|risky|dangerous`）
- `packages/core/src/agent/agent-loop.ts` —— `executePlan()` 逐步执行 + 两阶段重试 + `plan_resplit`/`task_pause`（`:1422`）

**Web 分流层**：
- `packages/web/server/src/services/agent-service.ts` —— `guardedRun` 三路分流（`hasActionIntent` `:253`、分流 `:1008-1134`、`executePlan` 调用 `:1141`）
- `packages/web/server/src/services/agent-service.ts` 内 `toPlanSafety` / `toPlanComplexity` —— 将 planner 的 `safe|caution|danger` 适配为 executePlan 的 `safe|risky|dangerous`（`:9` / `:14`）

> 对应 Java 实现在 `ai-coding-tool-java/`，结构一一对应，可对照阅读（双栈策略：TS 先跑通验证架构，Java 同步实现）。
