# Agent 开发学习文档（基于本项目实际实现）

> 适用读者：有 Java / Web 背景、但**没写过 Agent** 的开发者。
> 前置阅读：`learning-guide.md` 的 §2.3「Agent Loop（Agent 循环）」——先建立 ReAct 的直觉。
> 本文不重复科普概念，只讲**本项目的 Agent 是怎么写出来的**，重点是最关键的「人在回路（HITL）中断-恢复」机制。

---

## 1. Agent 的核心：ReAct 循环

ReAct = **Reasoning（推理）+ Acting（行动）**。一句话概括：

```
循环 {
  1. 把对话历史 + 系统提示发给 LLM
  2. LLM 返回：要么「纯文本回答」，要么「我要调工具 X，参数是 Y」
  3. 如果是调工具 → 真正执行它，把结果塞回对话历史
  4. 回到 1，让 LLM 看到工具结果再决定下一步
  5. LLM 认为做完了 → 退出循环
}
```

本项目把这套循环写在了 **`packages/core/src/agent/agent-loop.ts`** 的 `AgentLoop` 类里。它有两个**对外入口**（你一定要分清）：

| 入口 | 用途 | 什么时候走 |
|------|------|-----------|
| `run(userMessage)` | 简单对话 / 单步任务 | 用户没要求拆计划、或任务足够简单直接干 |
| `executePlan(userMessage, plan)` | 多步计划任务 | 任务复杂，先让 Planner 拆成 N 个步骤，再逐个步骤跑 ReAct 子循环 |

**为什么有两个？** 因为「写个登录接口」可能要：看项目结构 → 建 Controller → 建 Service → 建测试，这是多步，适合 `executePlan`；而「解释一下这段代码的 bug」只是聊天，适合 `run()`。两者本质都是上面的 ReAct 循环，只是 `executePlan` 在「每步」外再包了一层循环，且多了「步骤级确认」。

**它们共用什么**（这就是代码不重复的关键，见后文「去重」）：
- `ensureInitialized()`：首次运行时加载 `.aitoolrc`、连 MCP、注册 RAG 工具、构建 system prompt——两路径完全一样，抽成共用方法。
- `gateToolExecution()`：HITL 工具确认门，两路径都要确认工具，抽成共用。
- `executeWithTimeout()`：带超时的工具执行（防单个卡死工具阻塞整个循环）。

---

## 2. AgentEvent：core 与 UI 之间的「事件流」协议

Agent 跑起来后，不是「算完一次性返回结果」，而是**一边跑一边往外吐事件**。原因：
- LLM 是流式输出的（一个字一个字来），UI 要实时显示；
- 中途要「暂停等人确认」（HITL 中断），不能用普通 `return`。

所以 `run()` / `executePlan()` 都写成 **异步生成器**（`async function*`），用 `yield` 把事件逐个抛给上层：

```ts
// 上层（Web 服务）这样「订阅」事件流：
for await (const ev of agent.run(userMessage)) {
  // ev 就是 AgentEvent：text / tool_start / tool_end / interrupt / task_step / done ...
  ws.send(toClient(ev));
}
```

`AgentEvent` 是一个**联合类型**（`packages/core/src/index.ts`），按 `type` 字段区分：

| type | 含义 | 给 UI 的提示 |
|------|------|------|
| `text` | LLM 流式文本片段 | 直接追加到聊天框 |
| `tool_start` | 即将执行某个工具 | 状态栏显示「正在执行 xxx」 |
| `tool_end` | 工具执行完毕 | 显示工具结果 |
| `interrupt` | **需要人确认/输入**（HITL） | 弹出确认卡（见 §4） |
| `task_plan` | 计划已生成（步骤列表） | 右侧任务面板渲染树 |
| `task_step` | 某步骤状态变化（running/completed/failed） | 更新步骤节点 |
| `task_pause` | 任务暂停（用户拒绝/步骤失败） | 黄色横幅 |
| `task_done` | 任务完成 | 最终报告 |
| `thinking` | 规划/步骤推理（"深度思考"） | 可选展示 |

**一句话记住**：`AgentEvent` 就是 core 和前端之间的「电报协议」，前端按 `type` 决定怎么渲染。

---

## 3. 工具系统（Tool Registry）

LLM 不能自己动文件/跑命令，它只能「说」我要调哪个工具。工具由代码实现。

每个工具（`packages/core/src/index.ts` 的 `Tool` 接口）有三要素：
1. **definition**：名字 + 自然语言描述 + **参数 JSON Schema**（告诉 LLM 要传什么参数）；
2. **riskLevel**：`'safe' | 'moderate' | 'dangerous'`——危险等级；
3. **handler**：真正干活的 `(params, context) => Promise<ToolResult>`。

执行流程：
1. LLM 通过 function calling 返回 `{ tool: "write_file", arguments: "{...}" }`；
2. core 调 `toolRegistry.execute(name, params, { workspacePath, sessionId })`；
3. handler 执行，返回 `{ success, output, error? }`；
4. core 把这个结果塞回对话历史，LLM 下一轮看到结果继续。

**风险等级**是本项目的重点：`moderate` 在工具门里会被**归一化为 `risky`**（`agent-loop.ts` 的 `normalizedLevel`），统一成 `safe | risky | dangerous` 三档，避免到处分支。

---

## 4. ★ HITL：人在回路的中断-恢复（本项目最该懂的部分）

### 4.1 为什么必须有 HITL

Agent 能执行**危险操作**：`rm -rf`、`git push --force`、读写 `.env` 里的密钥。如果 LLM 自己「放行」，可能删库、泄露凭证。所以**危险动作必须由真人点「确认」**。

此外还有「凭证过滤」：`filterCredentials()` 会在流式文本吐给 UI 前，用正则把 `sk-...` / `Bearer ...` / `ghp_...` / JWT 等替换为 `[REDACTED]`，防止密钥在聊天框里泄露。

### 4.2 中断-恢复的四个角色（看 `agent-loop.ts`）

这是整套机制的核心，记住四步：

1. **`yield { type: 'interrupt', ... }`** —— core 把「需要你确认」作为一个**事件**抛出来（而不是卡住线程）。事件里带 `interruptId`、`kind`(confirm/choice/input)、`title`、`message`，以及 `impact`（高危影响说明）。
2. **`awaitInterrupt(interruptId)`** —— 把当前生成器**挂起**，等用户响应。带超时（默认 10 分钟），超时按「拒绝」处理，防止 generator 永久挂起。
3. **`resolveInterrupt(interruptId, resp)`** —— **Web 层**收到用户点击后调用它，唤醒挂起的 generator，把用户响应（`approved` / `optionId` / `text`）传回来。
4. **`renderResponse(resp)`** —— 把用户响应**转写成一条对话消息**写回 `this.messages`（这叫「记忆回流」）。下一轮 LLM 看到的就不是「工具执行了」，而是「用户说：拒绝/确认/填了 xxx」，**据此重新推理**。

> 类比：就像你让实习生干活，他问「要 rm -rf 吗？」。你回答后，他把你的回答记到笔记本里，再决定下一步——而不是闷头执行。

### 4.3 统一工具门 `gateToolExecution()`（重点中的重点）

`run()` 和 `executePlan()` 每执行一个工具前，都要先过这个门。**为什么抽成共用方法？** 因为两个路径都要确认，如果各写一份，容易出现「run() 确认了、executePlan 没确认」的不一致——这正是本项目早期踩过的坑。

门里的决策逻辑（见方法内注释）：
- `supervision='full'`：每个工具调用前都确认；
- `supervision='risky-only'`：只有 risky/dangerous 才确认；
- `supervision='step'`（默认）：每步确认（executePlan 的步骤级中断承担）；
- `dangerous`：**硬底线，无论如何必确认**；
- 工具声明了 `requiresApproval` → 必确认。

**实现技巧（易错点）**：这个门是**异步生成器** `async *gateToolExecution`，内部用 `yield` 把 interrupt 事件抛出去；调用方（`run` / `runStepReAct`）用 **`yield*`**（委托）把事件透传给更上层，并把 `yield*` 的返回值当作 `boolean`（放行/拒绝）。注意：**普通 `async` 函数里不能写 `yield`**，写成 `async *` 才合法。

拒绝时门内部：回填一条「工具失败」消息 + `yield tool_end`，然后返回 `false`，调用方 `if (!proceed) continue` 跳过该工具调用——LLM 下一轮会看到「用户拒绝了」，从而换思路。

### 4.4 步骤级中断（executePlan 特有）

`executePlan()` 里，每个计划步骤真正开跑前，先用 `AutoConfirmGate.shouldInterruptPlanStep()` 判定要不要确认。要确认就 `yield` 一个带 `stepId` 的 interrupt（危险步骤无论档位都中断）。用户拒绝 → 该步及后续全标 `skipped`，发 `task_pause` 把控制权交回用户。

### 4.5 信任渐进（§4.8.2「记住此授权」）

每次都点确认很烦。所以：
- 用户勾选「记住此授权」→ `saveTrustGrant()` 把 `(sessionId, toolName, riskClass)` 写进**会话级**信任档案（SQLite）；
- 下次同类工具要确认时，`getTrustGrant()` 读回，**直接跳过中断放行**；
- **dangerous 永不放行**（硬底线不放权）；
- 信任按 `sessionId` 隔离，防跨会话泄漏；
- 前端 `GlobalHitlArea.vue` 提供「信任授权」面板，可一键「收回」。

> 关键设计：信任**只有用户显式勾选「记住」才保存**——不是「放行过就记住」。否则会悄悄积累权限。

### 4.6 前端怎么挂载中断卡（双路径）

- **有 `stepId` 的 interrupt** → 挂在步骤节点 `TaskStepNode` 里渲染（计划任务）；
- **无 `stepId` 的 interrupt**（run() 直接模式没有计划树）→ 由 `GlobalHitlArea.vue` **全局兜底区**渲染（固定在右下角）。

`InterruptCard.vue` 按 `kind` 渲染三种交互：
- `confirm`：授权 / 拒绝（+ 高危 `impact` 红/琥珀横幅 + 「记住此授权」勾选）；
- `choice`：选项按钮（可附自定义输入）；
- `input`：自由录入（凭证类用密码框 `mask` 不回显）。

用户操作后，`useAgent.submitInterrupt()` 把响应经 WebSocket 回传后端，最终调用 `resolveInterrupt()`。

---

## 5. 安全红线（本项目不可逾越）

- **凭据过滤**：`filterCredentials()` 流式文本脱敏（§4.1）。
- **命令/路径防护**：`security-manager.ts` 维护命令黑名单（`rm -rf` 等）与路径白名单（只能在工程目录内）。
- **SSH 隧道拦截 / rm -rf 防护**：危险命令在 HITL 门里被 `describeImpact()` 标红提示，且 destructive 操作默认需确认。
- **信任隔离**：信任档案按 session 隔离，dangerous 永不放行。

---

## 6. 怎么扩展（动手指南）

**加一个新工具**（如 `my_tool`）：
1. 在 `packages/core/src/tools/` 下写 `my-tool.ts`，导出 `createMyTool()`，返回一个 `Tool`（definition + handler + riskLevel）；
2. 在 `core/src/index.ts` 的 `export` 列表里加一行；
3. 在 `agent-loop.ts` 的 `ensureInitialized()` 里 `this.toolRegistry.register(createMyTool(...))`（或直接注册）。LLM 会自动通过 function calling 发现它。

**加一种新的中断类型**：扩展 `InterruptKind`（`confirm | choice | input`），在 `InterruptCard.vue` 加对应 `v-if` 分支渲染，在 `useAgent.submitInterrupt` 回传对应 `InterruptResponse`。

**改监督粒度**：改 `Supervision`（`'step' | 'risky-only' | 'full'`）传入 `AgentLoop` 的 config，门逻辑会自动适配。

---

## 7. 关键文件地图

**核心（TypeScript，本项目参考实现）**：
- `packages/core/src/agent/agent-loop.ts` —— Agent 大脑：run / executePlan / runStepReAct / gateToolExecution / ensureInitialized / executeWithTimeout / 中断四件套
- `packages/core/src/session/session-manager.ts` —— 会话持久化 + 信任档案（save/get/delete/listTrustGrants）
- `packages/core/src/tools/tool-registry.ts` —— 工具注册与执行
- `packages/core/src/tools/bash-tool.ts` —— 命令执行工具（危险命令由 HITL 门统一拦截）
- `packages/core/src/security/security-manager.ts` —— 命令黑名单/路径白名单/凭据过滤
- `packages/core/src/planning/auto-confirm-gate.ts` —— 步骤级「是否需确认」判定
- `packages/core/src/index.ts` —— 所有对外类型（AgentEvent / Tool / InterruptResponse / Supervision ...）

**Web 桥接层**：
- `packages/web/server/src/services/agent-service.ts` —— 把 AgentEvent 翻译成 WSMessage 推给前端，并持久化步骤状态
- `packages/web/server/src/ws/chat-ws.ts` —— WebSocket 消息分发（含 `trust_list` / `trust_revoke`）
- `packages/web/src/composables/useAgent.ts` —— 前端订阅 WS 事件流，处理 interrupt / task_* 
- `packages/web/src/components/InterruptCard.vue` —— 中断交互卡
- `packages/web/src/components/GlobalHitlArea.vue` —— 全局 HITL 兜底区 + 信任管理
- `packages/web/src/types.ts` —— 前端 WSMessage 事件协议

> 对应 Java 实现在 `ai-coding-tool-java/`，结构一一对应，可对照阅读（双栈策略：TS 先跑通验证架构，Java 同步实现）。
