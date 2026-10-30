# 多题问卷 / 每题「其他」/ 补充信息收尾 / 回答内联回显 —— 设计开发文档（v2 · 执行流一等公民版）

> 登记号：V3 #47 ｜ 版本：v2（接 2026-09-24 16:57 初稿，按使用者视角重写）｜ 状态：设计稿（待用户确认后落地）
> 关联：#33（ask_user 单题闭环）｜ 竞品参考：用户 2026-09-24 提供的 4 张截图（多题问卷 + 每题「其他」+「补充信息（可选）」+ 回答后「向用户提问」回显块）

---

## 0. 设计理念（本版相对初稿的纠偏，重要）

初稿我沿用了「尽量小改、服务端零改动、回显先放末尾」的思路——**这是错的**。用户明确纠正：

> 要的是「完善的功能、从使用者角度开发、方便使用者且功能齐全」，而不是为省事拼最小改动；否则后续要调整优化又得大改。

本版据此确立三条原则：

1. **执行流一等公民**：Agent 向用户提问 / 用户回答，是 agent 执行过程里与「调工具」「改文件」平级的一步。它必须**内联出现在执行流里、发生在它该发生的那一轮**，而不是堆到对话末尾。
2. **单一数据源、可平滑迭代**：回显不另起一套结构（不新增 `ask_summaries` 表、不新增末尾卡片），而是成为既有「执行流段（`agent_activity`）」的一种段类型（`SegAsk`）。它随执行流一起持久化、刷新自动回放——**天然内联 + 刷新可恢复 + 零额外存储**。
3. **完整性优先于改动量**：凡是能让使用者更清楚、更方便的设计（分页角标、每题字数计数、补充题、回答回显、超时兜底），都做足；需要动的文件（执行流渲染链、core 事件）该动就动，不为省改动而留半成品。

> 说明：批量用「单张中断 + 前端本地向导」是**架构正确性**选择（干净的异步等待模型、断线重连直接复用、交互体验与竞品一致），不是「为少改服务端」——服务端仍需为 batch 形态与 `ask_resolved` 事件做适配。

---

## 1. 使用者视角：端到端体验（UX 剧本）

以「帮我把这套代码做缓存方案，缓存类型 / key 命名 / 过期策略都由你来定，你问我、我来拍板」为例：

1. Agent 思考后，在**当前这轮对话的执行流里**冒出一张「向用户提问」卡片（不是弹窗、不是末尾）：
   - 顶部角标 `1 / 3`，问题「缓存类型用哪种？」，下方 3 个选项（LocalCache / Redis / 两者结合）+「其他 [请输入] 0/500」。
   - 底部「上一步 / 下一步 / 取消」。
2. 用户点「下一步」→ 角标变 `2 / 3`（「key 命名规则？」）、`3 / 3`（「过期策略？」），每题都可选项或自由录入，每题「其他」都带 0/500 计数。
3. 最后一题之后自动多一道 `补充信息（可选）`：「还有什么需要补充的吗？（可选）」——留空也可提交。
4. 用户点「提交」→ **提问卡片收起**，同一轮执行流里原地出现一块「向用户提问」记录：**每道题 + 用户答案（答案加粗）**，可折叠；模型据此继续（把回答作为 user 消息回灌 LLM）。
5. 任务继续，执行流往下走（思考 → 工具 → 文件改动 …）。
6. 刷新页面 / 重开会话：该轮执行流从本地库回放，**回答记录仍在原位**，不丢失。

对使用者而言：提问与回答是「这一轮里发生的事」，看得见、找得到、不割裂。

---

## 2. 目标与范围

| # | 功能 | 竞品对照 | 当前缺口 | 本版做法 |
|---|------|---------|---------|---------|
| F1 | 多题问卷（1/3 翻页） | 截图 1-3：`2 of 3` + 上一步/下一步 | 一次只出一题 | 单张 batch 中断 + 前端本地向导（1/N） |
| F2 | 每题「其他」自由录入 | 截图 1-3：每题「其他 [请输入] 0/500」 | 仅 choice 有「其他」，无计数 | 每题 `allowCustom` + **0/500 实时计数** |
| F3 | 「补充信息（可选）」收尾题 | 用户诉求：每轮末尾补可选自由录入 | 完全没有 | `supplement` 默认 true，批量末尾自动追加 |
| F4 | 回答「提问+答案」回显 | 截图 4：可折叠「向用户提问」块，Q+答案加粗 | 答完卡片即清，看不到自己答了啥 | **执行流内联 `SegAsk` 段**（问答同块、刷新可恢复），非末尾卡片 |

**验收标准**：模型一次 `ask_user` 传 N 题 → 用户见带 `1/N` 向导、每题可选项/自由录入/「其他」0/500、末尾自动「补充（可选）」→ 提交后**本轮执行流内**出现可折叠回显块（Q+答案），刷新后仍在原位。

---

## 3. 现状（已完成，#33 单题闭环，本版在其上叠加）

- 工具：`core/src/tools/ask-user-tool.ts`（`<ask_user>`，`safe`，无需授权）。
- 拦截：`agent-loop.ts:1872 handleAskUser`、`awaitInterrupt`（:1691，超时兜底）、`resolveInterrupt`（:1724）、`renderResponse`（:1782）。
- 拦截点：`run()`（:955）与 `executePlan/runStepReAct`（:2826），均在权限门之前。
- 注册：`agent-service.ts:1483-1493`（web）、`cli/src/chat-loop.ts:214`。
- 服务端：`emitInterruptToClient`（:687）转发 `interrupt` + 落 `task_interrupts`；`resolveInterrupt`（:637）→ `mgr.resolveTaskInterrupt`。
- 前端：`useAgent.ts:834 case "interrupt" → taskStore.setInterrupt`；`submitInterrupt`（:1271）回传 `interrupt_result`；`InterruptCard.vue` 渲染 confirm/choice/input；`ChatPanelV3.vue:120-125` 卡片置于任务流底部（交互用，临时态）。
- 执行流：`stores/activity.ts` 定义 `ExecSeg = SegText|SegThinking|SegMeta|SegTool|SegFile`，`AgentActivity.vue` 按 `kind` 渲染；段落持久化于 `agent_activity` 表，刷新经 `loadActivity` 回放（**本版回显即落地于此**）。

**结论**：单题链路可用。本版把「批量 + 回显」做成执行流的一等公民，不推翻单题 intercept，但把回显从「末尾卡片」改为「内联段」。

---

## 4. 总体架构（内联段为核心）

```
LLM ──ask_user{questions:[Q1..QN], supplement:true}──▶ AgentLoop.handleAskUser
        │
        │  拼成 1 张 interrupt(kind:"batch", questions:[...], total=N)   ← 仅发一次
        ▼
   core awaitInterrupt(batchId) ──yield interrupt──▶ WS interrupt(batch)
        │                                                │
        │                                                ├─▶ 前端 InterruptCard【向导模式】1/N（交互用，临时态）
        │                                                └─▶ 前端 activityStore.pushAsk(msgId,{status:"asked",questions})
        │                                                      → AgentActivity.vue 本轮执行流内出现「向用户提问」段
        │                                         用户提交（向导收集全部答案）
        ▼◀── resolveInterrupt(batchId, resp) ◀── submitInterrupt({kind:"batch",answers})
   core 把每个答案转写为 [用户回答（ask_user）] 消息回灌 LLM
        │
        │  yield {type:"ask_resolved", interruptId, items:[{q,a}...]}   ← 新增：回答落执行流
        ▼
   server 透传 ask_resolved（含 items）
        │
        ▼
   前端 activityStore.updateAsk(msgId, interruptId, {status:"answered", answers})
        → AgentActivity.vue 同段原地展开「提问 + 答案（加粗）」，可折叠
        → finalizeStream 时随执行流落 agent_activity 表（刷新自动回放）
```

**要点**：提问卡（InterruptCard）是「收集输入的临时表单」；`SegAsk` 段是「发生后留在执行流里的永久记录 + 回显」。二者分离，职责清晰。

---

## 5. 数据契约

### 5.1 工具入参（`ask-user-tool.ts` 的 `parameters`）

```jsonc
{
  "question":   { "type": "string", "description": "单题模式：问题文本（不传 questions 时生效）" },
  "questions":  {
    "type": "array",
    "items": {
      "type": "object",
      "properties": {
        "question":    { "type": "string" },
        "options":     { "type": "array", "items": { "type": "string" } },
        "allowCustom": { "type": "boolean", "description": "choice 时允许「其他」自由录入，默认 true" },
        "inputType":   { "type": "string", "enum": ["text","password"] },
        "supplement":  { "type": "boolean", "description": "标记为「补充信息（可选）」题" }
      },
      "required": ["question"]
    },
    "description": "批量问题列表；提供则进入多题向导"
  },
  "allowCustom": { "type": "boolean" },
  "inputType":   { "type": "string", "enum":["text","password"] },
  "supplement":  { "type": "boolean", "description": "是否自动在末尾追加「补充信息（可选）」题，默认 true" }
}
```
- 向后兼容：`questions` 缺省时包成长度为 1 的批量，走同一套逻辑（**单题也获得内联回显**）。
- F3 默认开启：`supplement` 默认 `true`，任何 `ask_user` 末尾自动附一道可选自由录入「还有什么需要补充的吗？（可选）」；模型可 `supplement:false` 关闭。

### 5.2 `InterruptKind` 与 `InterruptQuestion`（`core/src/types/agent.ts`）

```ts
export type InterruptKind = "confirm" | "choice" | "input" | "batch";

export interface InterruptQuestion {
  qid: string;                                  // 批内唯一，回传锚点
  kind: "choice" | "input";
  question: string;
  options?: { id: string; label: string }[];    // 提供→choice
  allowCustom?: boolean;                         // choice 时附「其他」输入框
  mask?: boolean;                               // input 密码框
  placeholder?: string;
  supplement?: boolean;                          // 标记为补充信息题（展示区分）
}
```

### 5.3 `InterruptRequest` / `InterruptResponse` 增 batch 形态

```ts
// Request（core→前端）
| { type:"interrupt"; interruptId:string; kind:"batch"; title:string; questions:InterruptQuestion[]; total:number }

// Response（前端→core）
| { kind:"batch"; answers: Array<{ qid:string; kind:"choice"|"input"; optionId?:string; text?:string }> }
```
core 按 `qid` 与 `questions` 对齐逐一转写。

### 5.4 新增事件 `ask_resolved`（`AgentEvent` 联合 + ws.ts）

```ts
| { type:"ask_resolved"; interruptId:string; items: AskResolvedItem[] }

export interface AskResolvedItem {
  qid: string;
  kind: "choice" | "input";
  question: string;
  answerText: string;          // 已 renderResponse 后的可读文本（选项显 label/id；input 显原文；supplement 前缀「补充：」）
  supplement?: boolean;
  options?: { id:string; label:string }[];
}
```
> 命名说明：初稿用 `ask_summary` 且意图是「末尾汇总」。本版改名 `ask_resolved`，语义明确为「该中断已解决、把结构化问答落执行流」，与「末尾卡片」划清界限。

---

## 6. core 改动

### 6.1 `agent-loop.ts` `handleAskUser`（:1872）重构为批量 + 发 `ask_resolved`

```
buildQuestions(params):
  base = params.questions
        ?? [{ question, options, allowCustom, inputType }]
  if (params.supplement !== false)
     base.push({ question: "还有什么需要补充的吗？（可选）", kind:"input", supplement:true })
  return base.map(...) → InterruptQuestion[]   // 每项生成 qid + choice options 映射 {id:`opt_<i>`, label}

handleAskUser:
  const qList = buildQuestions(params)
  const interruptId = `it_ask_${genId()}`
  yield { type:"interrupt", interruptId, kind:"batch", title:"Agent 需要你确认（N 项）", questions:qList, total:qList.length }
  let resp
  try { resp = await awaitInterrupt(interruptId) }          // 沿用单 id
  catch { resp = batchPlaceholder(qList) }                  // 超时：每题占位，不永久挂起
  const items: AskResolvedItem[] = []
  for (const q of qList) {
     const a = resp.answers.find(x=>x.qid===q.qid)
     const text = renderAnswer(q, a)
     this.messages.push({ role:"user", content:`[用户回答（ask_user）] Q: ${q.question}\nA: ${text}` })
     items.push({ qid:q.qid, kind:q.kind, question:q.question, answerText:text, supplement:q.supplement, options:q.options })
  }
  yield { type:"ask_resolved", interruptId, items }          // ★ 内联回显事件（回答后发）
  return { success:true, output: items.map(i=>`Q:${i.question}\nA:${i.answerText}`).join("\n\n") }
```

- `renderResponse`（:1782）保留给单题 confirm/choice/input；新增 `renderAnswer(q,a)` 处理批量（choice→`用户选择：${label}`，input→`a.text||"[已填写]"`，supplement→前缀「补充：」）。
- 超时：批量窗口 `batchInterruptTimeoutMs = 15*60*1000`；`awaitInterrupt` 已按 ms 计时（:1691），传入即可。
- `awaitInterrupt` / `resolveInterrupt` / `pendingInterrupts`：**结构不改**（仍按单 id 配对；batch 只是单 id 上挂多题）。

### 6.2 `types/agent.ts`
- `InterruptKind` += `"batch"`；`InterruptRequest` 增 batch；`InterruptResponse` 增 batch；新增 `InterruptQuestion` / `AskResolvedItem` / `AskResolvedEvent` 并加入 `AgentEvent` 联合。

### 6.3 `ask-user-tool.ts`
- `parameters` 按 §5.1 扩展；`description` 同步 `questions`/`supplement` 用法。

---

## 7. server 改动（`agent-service.ts`）

- `emitInterruptToClient`（:687）：**该方法是硬编码白名单转发**，当前只转发 `interruptId/stepId/planId/kind/title/message/options/allowCustom/mask/placeholder/riskLevel/impact/allowRemember`，**不含 `questions`/`total`**。因此本版必须在此白名单显式补 `questions: event.questions, total: event.total`（否则 batch 载荷在服务端被静默丢弃）。同时 `pendingInterruptMeta` 的 Map value 类型（:327）需加 `questions?: any[]; total?: number;`，`saveTaskInterrupt` 落库载荷（:718）也补 `questions/total`（审计用，向后兼容、best-effort）。`replayPendingInterrupt`（:737）复用同一白名单，字段补齐后断线重连自动带上批量题。
- `resolveInterrupt`（:637）：收到 `kind:"batch"` 响应 → `agent.resolveInterrupt(interruptId, resp)` 解锁 core；core 随后经事件流 yield `ask_resolved`，本服务的 `processAgentEvent` 透传即可（**需在 wsMsg 映射里补 `items` 字段**，见下）。
- `processAgentEvent`：在 `wsMsg` 组装处为 `ask_resolved` 补 `items: event.items` 透传（当前通用映射未含 `items`，需加一行；其余字段照旧）。
- `replayPendingInterrupt`（:737）：batch 本身是单个 `interrupt` 事件，断线重连逻辑**直接复用**。

> 本版**不新增 `ask_summaries` 表 / `GET /ask-summaries` / `AskSummaryCard.vue`**（初稿方案）。回显进入执行流 `agent_activity`，与工具/文件段同源、同落库、同回放。

---

## 8. 执行流一等公民：`SegAsk` 段（回显核心，取代初稿 §8.5/§8.6）

### 8.1 `stores/activity.ts`

新增段类型并加入 `ExecSeg` 联合，配套 `pushAsk` / `updateAsk`：

```ts
export interface SegAsk {
  kind: "ask";
  id: string;                                  // = interruptId（与 pendingInterrupt 对齐，便于更新）
  status: "asked" | "answered" | "timeout";
  questions: AskQView[];                       // 提问（结构化，渲染用）
  answers?: AskAView[];                        // 回答（answered 后填充）
  ts: string;
}
interface AskQView { qid:string; kind:"choice"|"input"; question:string; options?:{id:string;label:string}[]; allowCustom?:boolean; supplement?:boolean; }
interface AskAView { qid:string; kind:"choice"|"input"; optionId?:string; text?:string; }

export type ExecSeg = SegText | SegThinking | SegMeta | SegTool | SegFile | SegAsk;

// store 内：
function pushAsk(messageId: string, seg: SegAsk) {
  closeText(messageId);
  ensure(messageId).push(seg);
}
function updateAsk(messageId: string, id: string, patch: Partial<SegAsk>) {
  const t = get(messageId).find((s): s is SegAsk => s.kind === "ask" && s.id === id);
  if (t) Object.assign(t, patch);
}
```
- `finalizeStream`（:202）无需特判：`SegAsk` 非 `running/awaiting`，收敛循环跳过即可，自然随执行流落库。
- 回放：`load()`（:252）已把 `agent_activity` 的 segments 原样还原为 `ExecSeg[]`，`SegAsk` 自动恢复（**刷新可恢复免费获得**）。

### 8.2 `AgentActivity.vue`（渲染内联回显块）

在段渲染循环（`v-for` over `segments`，:8）中为 `kind === "ask"` 增加分支：

```html
<div v-else-if="seg.kind === 'ask'" class="seg seg-ask" :class="`ask-${seg.status}`">
  <span class="gutter"><i class="g-dot ask" /></span>
  <div class="body">
    <button class="ask-row" @click="toggle('ask:' + seg.id)">
      <el-icon class="ask-ic"><ChatDotRound /></el-icon>
      <span class="ask-title">向用户提问（{{ seg.questions.length }} 项）</span>
      <span v-if="seg.status === 'asked'" class="ask-state awaiting">等待回答…</span>
      <span v-else class="ask-state">已回答</span>
      <el-icon class="caret-ic" :class="{ open: expanded['ask:' + seg.id] }"><ArrowRight /></el-icon>
    </button>
    <div v-show="expanded['ask:' + seg.id]" class="ask-detail">
      <div v-for="(q, qi) in seg.questions" :key="q.qid" class="ask-item">
        <div class="ask-q"><span class="qidx">{{ qi+1 }}.</span>{{ q.question }}<span v-if="q.supplement" class="badge-sup">补充</span></div>
        <div class="ask-a">{{ answerTextOf(seg, q) }}</div>
      </div>
    </div>
  </div>
</div>
```
- 默认**展开**（刚回答完用户最想看），折叠箭头留作长问卷收起。
- `answerTextOf`：从 `seg.answers` 按 `qid` 取对应答案文本；未回答显示「（待回答 / 超时占位）」。
- 样式：独立 `seg-ask` 视觉（区别于工具/文件段），`ask-ic` 用对话图标，答案加粗。

---

## 9. 前端 InterruptCard 向导（F1+F2+F3，交互用）

- `interrupt.kind === "batch"` 进入向导：
  - 顶部角标 `{{ index+1 }} / {{ total }}`（对应截图 `2 of 3`）。
  - 当前题按自身 `kind` 渲染：choice→选项按钮 +（`allowCustom` 时）「其他 [请输入]」输入框（**实时字数计数 `{{ len }}/500`**）；input→文本域（或 mask 密码框）。
  - 底部 `取消(ESC)` / `上一步` / `下一步`；最后一题「下一步」变「提交」。
  - F3 收尾题：最后那道 `supplement:true` 题即自动附加的「补充信息（可选）」，标题/占位按 `supplement` 区分样式。
- 提交：`submitInterrupt({ kind:"batch", answers: 收集到的全部 })`；`submitInterrupt` 逻辑保持不变（成功后 `clearInterrupt` 收起卡片）。
- 非 batch（confirm/choice/input 单题）渲染**保持不变**；但单题也会走 `pushAsk` → 同样获得内联回显（免费增强）。

---

## 10. 系统提示词（`core/src/prompts/system-prompt.ts` :92-93）

补充 `ask_user` 用法：
- 需要一次性向用户确认多件事，用 `questions` 数组一次抛出（而非多次调用、打断节奏）；
- `supplement` 默认会追一道「补充信息（可选）」，无需手动加；
- 选项能列就列 `options`，并保留 `allowCustom` 让用户自由补充。

---

## 11. 文件改动清单（落地时逐文件执行）

**core**
- `packages/core/src/types/agent.ts`（`InterruptKind`+batch；`InterruptQuestion`；`InterruptRequest/Response` batch；`AskResolvedItem/Event`）
- `packages/core/src/tools/ask-user-tool.ts`（parameters 扩展）
- `packages/core/src/agent/agent-loop.ts`（`handleAskUser` 批量重构 + `renderAnswer` + yield `ask_resolved`；批量超时参数）
- `packages/core/src/prompts/system-prompt.ts`（提示词补充）

**server**
- `packages/web/server/src/services/agent-service.ts`（`emitInterruptToClient` batch 分支；`processAgentEvent` 透传 `ask_resolved.items`）

**web**
- `packages/web/src/stores/activity.ts`（`SegAsk` + `ExecSeg` 联合 + `pushAsk`/`updateAsk`）
- `packages/web/src/components/AgentActivity.vue`（`kind==="ask"` 内联回显分支 + `answerTextOf`）
- `packages/web/src/types/task.ts`（`InterruptView` 增 `kind:"batch"`/`questions`/`total`）
- `packages/web/src/types/ws.ts`（`interrupt` 增 batch；`ask_resolved` 事件）
- `packages/web/src/composables/useAgent.ts`（`interrupt` 分支：batch→`setInterrupt` + `pushAsk(asked)`；新增 `ask_resolved`→`updateAsk(answered)`）
- `packages/web/src/components/InterruptCard.vue`（向导模式 + 每题「其他」0/500）

**CLI（可选 / 后续）**
- `packages/cli/src/chat-loop.ts`：若 CLI 也想要多题向导，需识别 `kind:"batch"`（当前 CLI 仅处理 confirm）；本设计 core 改动对 CLI 透明，列为 follow-up。

> 相对初稿**删除**：`ask_summaries` 新表、`GET /ask-summaries`、`AskSummaryCard.vue`、`ChatPanelV3.vue` 末尾渲染。回显统一由执行流承载——更少代码、更完整、单一数据源。

---

## 12. 风险与待确认

1. **回显位置（已定，纠偏初稿）**：内联于发生轮的执行流（`SegAsk`），**非末尾卡片**。初稿「v1=末尾」方案作废。
2. **批量超时**：建议 15min（单题维持 10min），超时按占位回答继续，不永久挂起，符合既有兜底。
3. **CLI 向导**：core 透明，CLI 终端交互需自行渲染 batch，列为后续。
4. **向后兼容**：旧单题 `ask_user` 包成 batch(1) 走同逻辑；单题也获内联回显（增强，非破坏）。
5. **持久化**：复用既有 `agent_activity` 段落 JSON，无新增表、无迁移风险；`task_interrupts` 仅作审计，批量列 nullable。
6. **`asked` 态刷新**：若用户在提问卡弹出时刷新，执行流已落 `SegAsk(status:asked)`，重连后 `replayPendingInterrupt` 重新弹卡；状态一致。

---

## 13. 验证计划

- core：`pnpm --filter @ai-tool/core build`（重建 dist，必须；否则运行期不生效）。
- web/server：`tsc --noEmit`；web：`vue-tsc --noEmit`（注意 `ChatPanelV3.vue` 既有预存 TS1005/1011 与本设计无关）。
- 实机：`pnpm run dev:web` → 构造多决策任务（例：「帮我定缓存方案，类型/key/过期都由你问我来定，外加任何补充」）→ 观察：向导 1/N、每题「其他」0/500、末尾「补充信息（可选）」、提交后**本轮执行流内**出现可折叠「向用户提问」块（Q+答案加粗）、刷新后回显仍在原位。

---

## 14. 落地顺序建议

1. core 类型 + 工具 schema + 提示词
2. core `handleAskUser` 批量 + yield `ask_resolved`
3. server `emitInterruptToClient` batch + `processAgentEvent` 透传 `ask_resolved`
4. web `activity.ts` 新增 `SegAsk` + `pushAsk`/`updateAsk`
5. `AgentActivity.vue` 内联回显分支
6. web 类型 + `useAgent`（`interrupt` pushAsked / `ask_resolved` updateAnswered）
7. `InterruptCard` 向导模式（F1+F2+F3）
8. tsc 校验 + 实机回归（同 §13）

---

## 15. 后续可扩展（证明本设计是「完整」而非「拼最小」）

`SegAsk` 是结构化段（questions + answers 全量保存），后续几乎零成本可加：
- **编辑/重答**：点击某题答案「重新回答」→ 重新发该 interrupt（按 qid 局部）。
- **按答案分支**：core 读 `answers` 决定后续步骤（如某选项触发追加提问）。
- **逐题串行中断**：若日后要「问一题、等答、再问下一题」，`SegAsk` 已能逐条 `pushAsk`/`updateAsk`，模型只改 `handleAskUser` 循环，前端渲染不用动。
- **回答导出 / 审计**：执行流段可整体导出为需求确认单。
- **多轮追问上下文**：`SegAsk` 与消息 id 绑定，跨轮上下文清晰，便于 summarizeRound 引用（呼应 #48 ① 用户提问入轨迹的方向）。
