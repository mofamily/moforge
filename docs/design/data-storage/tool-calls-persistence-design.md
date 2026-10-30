# 工具调用记录独立表存储 — 设计开发文档

- 作者：jizhen（与 WorkBuddy 结对设计）
- 初稿：2026-09-23 21:24:09
- 复审 v1：2026-09-23 22:00（补充 §1.4 三表职责边界；修正外键策略、迁移框架适配、清理范围）
- 复审 v2：2026-09-23 22:10（**代码逐条核对后修正致命坑**：基础 DDL 与 RENAME 冲突、写入点应在 server 监听器而非 core、session_id 遗漏、seed 用 agent_trace 列、直连守卫、message_id/duration 现实值）
- 状态：设计已定稿，待实现（用户要求暂不改代码；列删除延后至验证通过后）
- 关联：ai-coding-tool-ts（MoForge / @ai-tool/core）；DB 物理路径 `~/.ai-coding-tool/sessions.db`

---

## 1. 背景与问题

工具调用目前散存在 **4 处**，形成冗余且存在一张"死表"：

| 存储位置 | 类型 | 当前状态 |
|---|---|---|
| `agent_trace`（`kind='tool'`） | 表 | 正常，166 行 |
| `messages.tool_results` / `messages.tool_calls` | 消息表的列 | 正常（24 行非空） |
| `task_steps.tool_calls_json` | 步骤表的列 | 有写入但 UI 未读（冗余副本） |
| `task_tool_calls` | 表 | **0 行（死表）** |

### 1.1 实测证据（2026-09-23 对 `sessions.db` 体检）

- `agent_trace` 的 `tool` 行共 **166**，其中 **55 行带 `step_id`**（计划步骤级）、**111 行无**（直连模式）。`agent_trace` 列：`id, session_id, turn, step_id, kind, ts, entry_json`。
- `task_steps` = **0 行**；`task_tool_calls` = **0 行**。
- `messages.tool_results` 非空 **24 行**。
- `agent_events` 共 5336 行，其中 `tool_start` 168 + `tool_end` 168（实时事件流，详见 §1.4）。

### 1.2 根因

1. **外键卡死**：`task_tool_calls.step_id` 为 `NOT NULL REFERENCES task_steps(id)`，且应用开启外键强制
   （`session-manager.ts:118` `pragma("foreign_keys = ON")`）。`task_steps` 当前 0 行 → 任何插入 FK 失败，
   被 `agent-service.ts:1661` 的 best-effort catch **静默吞掉** → 0 行。
2. **步骤从未落 SQL**：历史 `INSERT OR REPLACE` 级联清空 / 接线晚，计划步骤从未写进 `task_steps`。
   `agent_trace` 中 55 个带 `step_id` 的 tool 行引用的 **23 个 `step_id` 在 `task_steps` 中 0 命中**，证实步骤不在 SQL 中。
3. **UI 根本不读该表**：前端每步工具调用来自 `timelineStore`
   （`TaskStepNode.vue:101` → `timeline.ts:127`，由 `agent_events` / `messages.tool_results` 注水），
   不读 `task_tool_calls`。`getLatestTaskSnapshot` 虽经 `/task-state` 把 `task_tool_calls` 数据回前端，
   但前端仅消费 `simpleTaskDone`，丢弃 `toolCalls` 字段。
4. **写入点不在 core**：真实持久化发生在 **web server 的事件监听器**（`agent-service.ts:1638`，订阅 `tool_start/tool_end` 事件），
   core `agent-loop.ts` 只 emit 事件、不写 SQL 工具表。该监听器被 `if (currentStep?.stepId && currentStep?.planId)` 守卫，
   **直连模式（无 plan）被排除** → 直连工具调用从未入库。

### 1.3 结论

`task_tool_calls` 是"**未写入 + 未渲染**"的死表；`agent_trace` 已完整覆盖"按步骤查工具调用"（带 `step_id`），
甚至已满足部分分析诉求。但 `agent_trace` 是扁平事件流，不适合做结构化聚合（GROUP BY 需逐行 parse `entry_json`）。

### 1.4 存储分层职责边界（合理冗余 vs 坏冗余）★复审新增

用户质疑"消息记录不该有两份"。澄清：**真正的对话消息只有一份（`messages` 表），前端稳定视图也只查它**；
疑似"重复"的 `agent_events` / `agent_trace` 与 `messages` 是**三种不同抽象、服务三种不同消费者**，属 CQRS / 事件溯源的标准分层，并非错误复制。

| 表 | 行数 | 本质 | 消费者 | 到前端方式 | 是否保留 |
|---|---|---|---|---|---|
| `messages` | 128 | **对话转录（canonical transcript）** | ① LLM 每轮重喂 ② 聊天气泡 | REST `chatApi.getMessages`（`chat.ts:93`） | 保留（唯一消息真相源） |
| `agent_events` | 5336 | **实时事件流**（append-only） | 前端 WS 订阅，渲染流式/动画 | WebSocket 推送（`useAgent.ts` 的 `tool_start/tool_end` 处理器） | 保留（实时流不可被"查表"替代） |
| `agent_trace` | 825 | **结构化观测日志**（debug/复盘） | 调试面板、复盘、工具审计 | 按需查询（`ReplayOverlay.vue` 读原始流） | 保留（原始流 vs 结构化分层） |

- **合理冗余**：`agent_trace`(tool) 与 `agent_events`(tool_start/tool_end) 内容有重叠，但分别服务于"审计/复盘"与"实时时间线/回放"，属可辩护冗余；未来 `tool_calls` 成为规范查询源后可不再双写，但当前不删。
- **坏冗余（唯一要删的）**：`task_steps.tool_calls_json` —— 把工具调用整段又嵌进步骤行，**UI 从不读**，纯属意外副本。→ 本设计的删除目标（延后至验证通过后，见 §7 v18）。
- **协议必需（不是冗余）**：`messages.tool_results` —— LLM 下一轮必须把 `assistant(tool_calls)` + `tool(tool_results)` 配对回传，否则协议违规（#42-4 孤儿消息坑）。**必须保留**。

> 结论：对话消息本来就单一真相源（`messages`），前端稳定视图也只查它；"重复"是实时流 + 调试流故意与转录分开，是标准架构。唯一真冗余是 `task_steps.tool_calls_json`，本设计灭掉它。

---

## 2. 设计目标

- **G1 单一真相源**：工具调用只在一张规范化表落库，删除散落的 JSON 副本。
- **G2 双诉求兼得**：① 步骤级展示（某步调了哪些工具）② 后续分析（慢工具排行、失败率、跨会话审计）。
- **G3 展示零重 JOIN**：步骤/消息展示走索引点查；分析走 `GROUP BY`。
- **G4 覆盖直连模式**：无计划/无步骤的工具调用也能入库（修复当前外键卡死 + 监听器守卫排除）。

---

## 3. 整体存储架构（三层）

| 层 | 表 / 字段 | 角色 | 处置 |
|---|---|---|---|
| 转录本 | `messages` 表（含 `tool_calls` / `tool_results` 列） | LLM 协议必需（回合制回声）+ 对话渲染 | **保留**（是列不是表） |
| 结构化存储 | `tool_calls` 表（由 `task_tool_calls` 演进，**改基础 DDL 直接建新表**） | 唯一真相源：展示 + 分析 | **改造** |
| 原始流 | `agent_trace` 表 | 不可变事件流，回放 / 时间线 | **保留**（原始 vs 结构化分层） |
| 实时流 | `agent_events` 表 | WS 实时事件，流式 UI | **保留**（实时视图必需） |
| 冗余副本 | `task_steps.tool_calls_json` 列 | 步骤上的 JSON 副本 | **暂缓删除（验证通过后见 §7 v18）** |

> ⚠️ 关键澄清：`messages.tool_results` **不是冗余存储**，它是对话本身——
> LLM 下一轮必须把 `assistant(tool_calls)` + `tool(tool_results)` 配对回传，否则协议违规。

---

## 4. 数据模型

**注意**：表由**修改基础 DDL**（`session-manager.ts:257-268`）直接定义为 `tool_calls`，而非迁移里 RENAME
（原因见 §7.3 致命坑）。关键变更：`step_id` / `plan_id` 改为 **可空 + 非外键的索引列**，新增 `session_id`、`message_id`、`turn`、`error_text`。

```sql
CREATE TABLE IF NOT EXISTS tool_calls (
  id            TEXT PRIMARY KEY,
  session_id    TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  message_id    TEXT REFERENCES messages(id) ON DELETE CASCADE,            -- 新增, 可空
  plan_id       TEXT,                                                       -- 改：可空 + 非外键（仅索引引用）
  step_id       TEXT,                                                       -- 改：可空 + 非外键（仅索引引用）
  turn          INTEGER,                                                     -- 新增
  tool_name     TEXT NOT NULL,
  request_json  TEXT NOT NULL DEFAULT '{}',
  response_json TEXT NOT NULL DEFAULT '{}',
  status        TEXT NOT NULL DEFAULT 'success'
                  CHECK (status IN ('success','error','timeout')),
  error_text    TEXT,                                                        -- 新增
  duration_ms   INTEGER,
  created_at    TEXT NOT NULL
);

CREATE INDEX idx_tool_calls_session ON tool_calls(session_id);
CREATE INDEX idx_tool_calls_message ON tool_calls(message_id);
CREATE INDEX idx_tool_calls_step    ON tool_calls(step_id);
CREATE INDEX idx_tool_calls_plan    ON tool_calls(plan_id);
CREATE INDEX idx_tool_calls_tool    ON tool_calls(tool_name, session_id);
```

约束说明：直连模式 `step_id` / `plan_id` 为 `NULL` 仍可入库（满足 **G4**）；计划模式三者齐备。

> ⚠️ **外键策略修正（复审关键）**：`step_id/plan_id` 设为硬外键会与历史数据迁移冲突——`agent_trace` 中 55 个带 `step_id` 的 tool 行引用的 `step_id` 在 `task_steps`（SQL）中 0 命中。故改为**可空 + 非外键的索引列**，仅作引用字符串；历史数据全量迁入，未来写入也只存引用。代价：删 step 不再级联删其 tool_calls（审计数据保留，可接受）。
>
> 📛 **命名防混淆**：`messages.tool_calls`（列，OpenAI 协议格式）≠ `tool_calls`（本设计的新表）。两者同名不同物，实现时一律用表名 `tool_calls` 区分。

---

## 5. 写入设计（落库点在 server 事件监听器，不在 core）

- **单一写入方法**：`SessionManager.recordToolCall({ id, sessionId, messageId, stepId, planId, turn, toolName, requestJson, responseJson, status, errorText, durationMs })`，内部单事务 `INSERT OR IGNORE`（替换现有 `batchInsertToolCalls`）。
- **主键与幂等（★复审，本轮代码实证）**：`id` 取 `event.toolCallId || crypto.randomUUID()`，**与现有监听器 `agent-service.ts:1637` 完全一致**。优先用稳定的 `toolCallId`；原因：`useAgent.ts:322` 注释指出授权二次触发会使 `tool_start` 重发且 `toolCallId` 相同，用稳定 `toolCallId` + `INSERT OR IGNORE` 可去重（历史回填 v17 用 `agent_trace.id` 作另一命名空间，二者不冲突）。
  > 实证：`core/src/types/agent.ts:24` 的 `tool_end` 事件定义含 `toolCallId: string`，`agent-loop.ts` 全部 `tool_end` 发出点（:962/:1006/:1067/:1170/:2828 等）均带 `toolCallId: tc.id`；现有监听器 :1637 已写 `const persistedToolCallId = event.toolCallId || crypto.randomUUID()`。本设计沿用此式，无需另造。
  > 边缘：HITL 拒绝时 core 发出的 `tool_end` 的 `toolCallId` 为空串（见 `useAgent.ts:351`），此时退回随机 UUID 属极个别情况，不产生功能问题。
- **调用位置（★复审修正：在 web server 事件监听器，而非 core `agent-loop.ts`）**：
  - 现有持久化入口是 `agent-service.ts` 中订阅 `tool_start`/`tool_end` 的处理器（约 :1625-1661），它已持有 `sessionId`（处理器入参）与 `currentStep`（`sessionCurrentStep.get(sessionId)`，plan 模式带 `planId`+`stepId`，见 :1743）。
  - 在此处把 `batchInsertToolCalls([...])` 调用替换为 `mgr.recordToolCall({...})` 即可，**无需改动 core 执行流**（尊重"尽量少动 core"的红线）。
  - core `agent-loop.ts` 的 `yieldToolTrace`（:1539，调用点 run():1008 / runStepReAct():2896 / 经 executePlan 委托）继续负责写 `agent_trace` 原始流，保持"单一写入路径"语义。
- **放宽直连守卫（满足 G4，★复审修正）**：现有 `if (mgr && currentStep?.stepId && currentStep?.planId)`（:1636）会排除直连模式。改为
  `if (mgr)` 并在调用 `recordToolCall` 时传 `stepId: currentStep?.stepId ?? null`、`planId: currentStep?.planId ?? null`，
  使直连模式工具调用也入库（`step_id`/`plan_id` 为 NULL）。
- **字段现实值（★复审诚实标注）**：
  - `sessionId`：监听器入参，**可用**。
  - `stepId` / `planId`：plan 模式来自 `currentStep`；直连模式 `null`。
  - `messageId`：**事件未携带**，落地后实际多为 `NULL`（需要的话后续可增强 `tool_end` 事件携带 assistant 消息 id）。
  - `turn`：事件未携带，可后续在监听器内按会话自增计数；当前多为 `NULL`。
  - `durationMs`：现有监听器硬编码 `0`（:1646）。若需真实耗时，可在监听器内用 `tool_start`/`tool_end` 时间戳差值计算；当前多为 `0`/`NULL`。
  - `status` / `errorText`：由 `event.result.success` 推导（超时已在 runStepReAct 归一为 `success:false`）。
- **删除旧双写**：移除 `agent-service.ts:1638` 的 `batchInsertToolCalls` 调用与 `:1649-1659` 的
  `task_steps.tool_calls_json` 双写；移除 `session-manager.ts:1106` 的 `updateTaskStep` 对 `tool_calls_json` 的写入；
  统一由 `recordToolCall` 负责。

---

## 6. 读取设计（无重 JOIN）

| 场景 | 查询 | 说明 |
|---|---|---|
| 步骤展示 | `SELECT * FROM tool_calls WHERE step_id=? ORDER BY created_at` | `TaskStepNode` 用，索引点查 |
| 消息展示 | `SELECT * FROM tool_calls WHERE message_id=? ORDER BY created_at` | 聊天气泡展开 |
| 按工具分析 | `SELECT tool_name, COUNT(*), AVG(duration_ms), SUM(status='error') FROM tool_calls WHERE session_id=? GROUP BY tool_name` | 规范化表天职 |
| 全会话审计 | `SELECT * FROM tool_calls WHERE session_id=? ORDER BY created_at` | 回放 / 审计 |
| 关联标题（可选） | 上述结果 `LEFT JOIN task_steps / messages` 取标题 | 仅展示需要，毫秒级 |

**前端双源说明（复审新增）**：
- **实时进行中**：时间线由 `agent_events` WS 流驱动（`tool_start/tool_end` 实时动画）——这是"查表"做不到的，因为数据还没生成成最终行。
- **重载 / 历史视图**：步骤工具调用改由 `GET /tool-calls?stepId=` 查 `tool_calls` 表（`TaskStepNode` 数据源从 `timelineStore.getStepToolCalls` 切到该接口）；消息展开由 `GET /tool-calls?messageId=`。
- 两者不冲突：`agent_events` 负责"动"，`tool_calls` 负责"持久 + 分析"。**避免重复渲染**：实时路径不写回展示副本，仅监听器落库一次。

---

## 7. 迁移方案（★复审 v2 重大修正：改基础 DDL，不靠 RENAME）

### 7.1 框架约束（原稿重大遗漏）

`session-manager.ts` 的 `migrate(version, table, col, sql)` 实现为：
```ts
const migrate = (version, table, col, sql) => {
  if (applied.has(version)) return;                 // 版本是 schema_migrations 主键 → 重复版本被跳过
  if (!hasColumn(table, col)) this.db.exec(sql);    // 仅适合 ADD COLUMN
  record(version);
};
```
→ **约束**：① 版本号不可重复；② `hasColumn` 守卫只适配 `ADD COLUMN`，RENAME / 重建表 / 数据回填无法用它表达。

### 7.2 新增原语 `migrateRaw`（建议加入 initSchema）

```ts
const migrateRaw = (version: number, fn: () => void): void => {
  if (applied.has(version)) return;   // 复用 initSchema 内的 applied 集合，与 migrate() 同源
  fn();                                              // fn 内部须幂等（IF NOT EXISTS / 先 DROP IF EXISTS）
  this.db.prepare(`INSERT OR IGNORE INTO schema_migrations(version, applied_at) VALUES(?,?)`)
      .run(version, new Date().toISOString());
};
```

### 7.3 ⚠️ 致命坑：不能只靠迁移 RENAME（必须改基础 DDL）

`initSchema` 在 `migrate()` 之前会执行主 `this.db.exec(...)` 块，其中包含
`CREATE TABLE IF NOT EXISTS task_tool_calls (...)`（`session-manager.ts:257-268`）。
若仅在迁移里 `RENAME task_tool_calls → tool_calls`，**下次启动时该基础 DDL 会重建出空的 `task_tool_calls`**，
而迁移再跑 `RENAME` 时 `tool_calls` 已存在 → 冲突 / 重复表；且 `getTaskToolCalls`(:1468)、`batchInsertToolCalls`(:1156)
的 SQL 仍写死 `task_tool_calls` → rename 后直接报错。

**正确做法**：
1. **修改基础 DDL**（§4 的 `tool_calls` 新 schema 直接建在 `session-manager.ts:257` 处），删除旧的 `task_tool_calls` DDL **及 :270-277 的 3 个 `idx_task_tool_calls_*` 索引定义（idx_task_tool_calls_step / plan / name）**，一并替换为 §4 的 5 个 `idx_tool_calls_*` 索引。
2. 迁移只负责**清理孤儿旧表**与**回填历史数据**，不再负责建表/Rename。

### 7.4 v16：清理孤儿旧表（migrateRaw）

```ts
migrateRaw(16, () => {
  // task_tool_calls 是 0 行死表（数据已在 agent_trace），直接丢弃无损失；历史数据由 v17 从 agent_trace 回填
  this.db.exec(`DROP TABLE IF EXISTS task_tool_calls;`);
});
```
> 说明：基础 DDL 已建好 `tool_calls`（新 schema）。旧 `task_tool_calls` 在用户库中存在（0 行），DROP 即可；
> 全新库无此表，`DROP IF EXISTS` 安全跳过。

### 7.5 v17：从 `agent_trace` 回填历史数据（幂等；优先用 agent_trace 列）

`agent_trace` 列含 `session_id / turn / step_id / ts`，`entry_json` 含 `toolName / params / result`。

```ts
migrateRaw(17, () => {
  this.db.exec(`
    INSERT OR IGNORE INTO tool_calls
      (id, session_id, message_id, plan_id, step_id, turn, tool_name, request_json, response_json, status, error_text, duration_ms, created_at)
    SELECT
      a.id,                                  -- agent_trace.id（UUID，作主键，保证幂等）
      a.session_id,                          -- ★ 用 agent_trace 列，非 entry_json
      NULL,                                  -- message_id：事件未携带
      NULL,                                  -- plan_id：agent_trace 无此列
      a.step_id,                             -- agent_trace 列（55 行有值，111 行为 NULL）
      a.turn,                                -- agent_trace 列
      COALESCE(json_extract(a.entry_json, '$.toolName'), 'unknown'),
      COALESCE(json_extract(a.entry_json, '$.params'), '{}'),
      COALESCE(json_extract(a.entry_json, '$.result'), '{}'),
      CASE WHEN COALESCE(json_extract(a.entry_json, '$.success'), 1)=0 THEN 'error' ELSE 'success' END,
      NULL,                                  -- error_text：可由 result.error 解析，此处留 NULL
      NULL,                                  -- duration_ms：agent_trace 无
      a.ts                                   -- agent_trace 列（UTC ISO）
    FROM agent_trace a
    WHERE a.kind='tool'
      AND a.session_id IN (SELECT id FROM conversations);  -- 过滤孤儿 session，避免 tool_calls.session_id 外键失败（agent_trace.session_id 非外键，:360）
  `);
});
```

> **历史回填说明**：seed 后 `tool_calls` 应有 166 行；其中 `message_id`/`plan_id`/`duration_ms` 恒为 NULL，
> `step_id` 保留原始引用字符串（即便 `task_steps` 中无对应行，因已改非外键，可正常入库）。
> `status` 由 `result.success` 推导；`created_at` 取 `agent_trace.ts`。

### 7.6 v18：延后清理（待验证通过后，单独版本）

```ts
// 仅在所有验证（§10）通过后执行；在此之前 tool_calls_json 保留以便回滚比对
migrate(18, "task_steps", "tool_calls_json", `ALTER TABLE task_steps DROP COLUMN tool_calls_json`);
```
> `better-sqlite3 ^11.0.0`（捆绑 SQLite ≥ 3.46）→ `DROP COLUMN` 受支持（≥3.35 即可），**v18 安全**。
> 执行前须确认全代码库已无 `task_steps.tool_calls_json` 的**读取**方（见 §8）。
>
> ⚠️ **实现纪律（关键）**：v16（DROP 旧表）与 v17（seed）随首版一起发布；**v18 的 `migrate(18, ...)` 调用首版实现时【不要】写入 migrate 序列**——否则下次启动会立即执行删列，违背"延后至验证通过"的决策。v18 应在验证全部通过后，作为**独立一次迁移提交**加入。

---

### 7.7 实现落点（消除"写到哪"的歧义，★本轮补）

- **`migrateRaw` 定义位置**：在 `initSchema` 内部、`migrate` 闭包（:149）之后定义，与 `migrate` 同作用域，可直接访问 `applied`（`Set<number>`）与 `this.db`。
- **迁移调用插入点**：现有迁移序列末位是 `migrate(15, ...)`（:411），其后追加 `migrateRaw(16, ...)` 与 `migrateRaw(17, ...)`。
  此时基础 DDL 已在前面的 `db.exec` 块建好 `tool_calls`（空表），故 v17 可直接 `INSERT ... SELECT` 回填；v16 先 `DROP TABLE IF EXISTS task_tool_calls` 清孤儿旧表。
- **v18 不在此处写**：删 `task_steps.tool_calls_json` 列延后至验证通过，届时独立追加 `migrate(18, "task_steps", "tool_calls_json", ...)`，不随首版迁移序列执行。

---

## 8. 待清理 / 影响范围

- **改基础 DDL（必需，★复审修正）**：`session-manager.ts:257-277` 将 `task_tool_calls` 旧 DDL **及其 3 个索引**（`idx_task_tool_calls_step` :270 / `idx_task_tool_calls_plan` :273 / `idx_task_tool_calls_name` :276）整体替换为 §4 的 `tool_calls` 新 schema + 5 个 `idx_tool_calls_*` 索引。**仅改表 DDL 不改索引会导致 `this.db.exec` 抛「no such table: task_tool_calls」→ initSchema 失败 → 应用无法启动**（见 R13）。
- **改 SQL 字符串（rename 后必崩，★复审修正）**：
  - `getTaskToolCalls`（`session-manager.ts:1468`）：`FROM task_tool_calls` → `FROM tool_calls`。
  - `batchInsertToolCalls`（`session-manager.ts:1156`）→ 整段替换为 `recordToolCall`，INSERT 目标 `INTO task_tool_calls` → `INTO tool_calls` 且**必须包含新列 `session_id`**（否则 NOT NULL 报错）。
  - 其余 `task_tool_calls` 的**注释性引用**（:129/:201/:527/:922/:981/:983/:1139）不破坏运行，建议同步更新措辞以保持一致。
- **移除写入方（与 v16/v17 同步）**：
  - `agent-service.ts:1638` `batchInsertToolCalls([...])` 调用 → 改为 `mgr.recordToolCall({...})`；
  - `agent-service.ts:1649-1659` `task_steps.tool_calls_json` 双写 → 删除；
  - `session-service.ts:1636` 守卫 `if (mgr && currentStep?.stepId && currentStep?.planId)` → 放宽（见 §5，覆盖直连模式）；
  - `session-manager.ts:1106` `sets.push("tool_calls_json = ?")` 的 `updateTaskStep` 写入 → 删除。
- **移除类型 / 读取方（与 v18 同步）**：
  - `packages/web/src/api/chat.ts:62` `tool_calls_json: string;` 类型声明 → 删除；
  - `agent-service.ts:1650` 对 `existingStep.tool_calls_json` 的解析读取 → 删除；
  - grep 全仓确认仅上述 4 处涉及 `tool_calls_json`，前端无其它读取。
- **新增步骤级读取方法（与 §6 对齐，★本轮补）**：现有 `getTaskToolCalls(planId)` 仅按 `plan_id` 查（:1466-1469），
  而历史回填数据 `plan_id` 恒为 NULL（agent_trace 无此列）→ `getTaskToolCalls(plan.id)` 对历史数据返回空。
  因此步骤级展示（§6 `WHERE step_id=?`）必须新增 **`getToolCallsByStep(stepId)`** 与 **`getToolCallsByMessage(messageId)`**
  两个读取方法（或在 `getTaskToolCalls` 增加可选 `stepId` 参数），并在 server 新增 **`GET /tool-calls?stepId=&messageId=`** 路由；
  否则 `TaskStepNode` 的历史步骤工具调用读不出来（仅新产生的 plan 模式调用能经 `getLatestTaskSnapshot.toolCalls` 命中）。
- **改名引用**：`getTaskToolCalls` → `getToolCalls`、`batchInsertToolCalls` → `recordToolCall`（或保留原名）；DDL 与索引名同步。
- **保留**：`messages.tool_results` / `messages.tool_calls` 列（协议）；`agent_trace`；`agent_events`。
- **路由落点（★本轮补）**：`GET /tool-calls?stepId=&messageId=` 加在 `packages/web/server/src/routes/chat.ts`
  （该文件 :12 已 `const sessionManager = getSessionManager()`，可直接调用 `sessionManager.getToolCallsByStep` /
  `getToolCallsByMessage`，沿用 :44 `/task-state` 的 try/catch 包裹风格）。
- **方法改名建议（★本轮补）**：保留 `getTaskToolCalls` 原名，仅把它内部 SQL 的 `FROM task_tool_calls` → `FROM tool_calls`
  （避免改动 :1504 `getLatestTaskSnapshot` 的调用点）；新增 `getToolCallsByStep` / `getToolCallsByMessage` 两个方法另起名。
- **测试引用（★本轮补）**：实现前 grep 全仓测试文件是否引用 `batchInsertToolCalls` / `task_tool_calls`；当前 grep 仅 2 处
  （`session-manager.ts:1143` 定义 + `agent-service.ts:1638` 调用），**无测试引用**，删除/改名不会触发测试报错。
- **前端切换为第二阶段（★本轮补，重要）**：仅后端 + 路由落地时**不会破坏任何现有 UI**——前端仍走 `timeline`/`agent_events`
  实时流，刷新后由 `messages`/`agent_events` 重建，`tool_calls` 表会正确写入但暂不被 UI 读取（非"报错死表"，是"已正确写入未被展示"）。
  `TaskStepNode` / `MessageBubble` 切到 `GET /tool-calls` 查询是达成 G2"展示"的**第二阶段**，建议独立提交以降低风险；
  若只做第一阶段，设计 G1（单一写入真相源）已达成，展示能力待第二阶段补齐。

---

## 9. 风险与对策

| 风险 | 对策 |
|---|---|
| R1 改 schema 需重建 core dist | 由用户执行 `pnpm --filter @ai-tool/core build`；提供验证步骤 |
| R2 旧会话工具调用仅 `agent_trace` 有 | 经 v17 seed 后，旧会话工具调用已回填进 `tool_calls`；若跳过 seed，仍可 fallback 查 `agent_trace` |
| R3 写入点遗漏 → 部分调用漏记 | 统一在 `agent-service.ts` 监听器一处收口（替换原 `batchInsertToolCalls`），不分散到 core 多处 |
| R4 `step_id`/`plan_id` 改为非外键 → 失去引用完整性 | 可接受：审计数据即使 step 被删也保留；未来若需强一致可改应用层校验 |
| R5 迁移框架 `migrate()` 仅适配 `ADD COLUMN` | 已新增 `migrateRaw(version, fn)` 原语；且每个逻辑步骤用**独立版本号** |
| **R6（致命）基础 DDL 与 RENAME 冲突** | **已修正**：改基础 DDL 直接建 `tool_calls`（§7.3），迁移仅 DROP 孤儿旧表 + seed；不再 RENAME |
| **R7 写入点位置错误** | 原稿误置于 core `agent-loop`；**修正**为 web server 事件监听器（与现有架构一致、少动 core 执行流） |
| **R8 直连守卫排除 G4** | 放宽 `agent-service.ts:1636` 守卫，直连模式也落库（`step_id`/`plan_id` 为 NULL） |
| **R9 `session_id` 遗漏** | 原稿 §4/§7 目标 DDL 要求 `session_id` NOT NULL，但原 `task_tool_calls` 无此列、迁移也漏加；**修正**为在基础 DDL 直接建好（§4），seed 用 `agent_trace.session_id` 列 |
| **R10 `message_id`/`duration_ms` 现实值** | 监听器事件未携带 messageId、duration 硬编码 0 → 落地后多为 NULL/0；属可接受，若需可后续增强事件 |
| R11 跨文档一致性 | 早期 `运行日志与Agent循环轨迹设计开发文档 2026-09-12` 曾结论"以 `agent_trace` 为唯一源并废弃 `tool_calls`"；本设计**反向**选择 `tool_calls` 为规范源。落地前建议在旧文档标注本设计为准 |
| R12 seed 外键/非空健壮性 | `agent_trace.session_id` 非外键（:360 无 REFERENCES），可能含孤儿 session；且 `entry_json` 缺字段时 `json_extract` 返回 NULL 会触发 `tool_calls` 的 NOT NULL 约束。已在 §7.5 用 `session_id IN (SELECT id FROM conversations)` 过滤 + `COALESCE(...,'{}'/'unknown')` 兜底 |
| R13 索引遗漏致启动崩溃 | 基础 DDL 的 `task_tool_calls` 含 3 个索引（:270-277），仅改表 DDL 不改索引会令 `this.db.exec` 抛「no such table」、initSchema 失败、应用无法启动。已纳入 §8 基础 DDL 改动范围 |
| **R14 seed 解析 `result` 致「malformed JSON」** | `agent_trace`(tool) 的 `entry_json` 中 `result` 常被存为**转义后的 JSON 字符串**（如 `"{\"success\":true,\"output\":\"…\"}"`）；若用 `json_extract(json_extract(entry_json,'$.result'),'$.success')` 二次解析，SQLite 严格 JSON1 解析器会对字符串内嵌的乱码/替换符字节报 `malformed JSON`，导致**整条 v17 seed 中止、tool_calls 永不回填**（实测 166 行中 3 行触发）。已修正：直接读顶层 `$.success`（`COALESCE(json_extract(entry_json,'$.success'),1)=0 → 'error'`），不再二次解析 result 字符串；166 行全部安全回填（见 §7.5 与实测） |

---

## 10. 验证方案

1. 改造后跑一次**计划任务**：发复杂任务触发 `executePlan`，观察 `tool_calls` 出现该 step 的工具行（`step_id` / `plan_id` 非空）。
2. 跑一次**直连任务**（简单问答带工具）：`tool_calls` 出现 `session_id` 非空、`step_id`/`plan_id` NULL 的行（验证 **G4** + R8 守卫放宽）。
3. `SELECT tool_name, COUNT(*), AVG(duration_ms) FROM tool_calls GROUP BY tool_name` 返回非空（验证分析）。
4. 前端步骤展开能看到工具调用（验证展示）。
5. seed 后 `SELECT COUNT(*) FROM tool_calls` ≈ **166**；`SELECT COUNT(*) FROM tool_calls WHERE step_id IS NOT NULL` ≈ **55**（验证历史回填，R9）。
6. 删除 `task_steps.tool_calls_json`（v18）后计划 / 步骤展示不受影响。
7. **重启验证**：重启 dev server 后 `tool_calls` 表仍存在且数据不丢（验证 R6 基础 DDL 冲突已解决，无重复建表）。

---

## 11. 后续可选

- 基于 `tool_calls` 做"工具使用热力图 / 失败率面板"（`UsagePanel` 扩展）。
- `agent_trace` 与 `tool_calls` 合并写入，避免双写（当前保留分层）。
- 增强 `tool_end` 事件携带 `messageId` / 计时，使 `tool_calls.message_id` / `duration_ms` 不再为 NULL（R10）。

---

## 附：本设计讨论的关键结论（供追溯）

- `task_tool_calls` 不是"该删的表"，而是"该扶正成唯一真相源的表"；通过改基础 DDL 直接建 `tool_calls`（放宽外键 + 加 `session_id` 等列）演进，而非新建再删旧。
- `messages.tool_results` 是 LLM 协议必需字段（列），**不是冗余表**，必须保留。
- 真正要删的冗余只有 `task_steps.tool_calls_json` 这一份 JSON 副本（延后至验证通过）。
- 展示不需要重 JOIN：步骤/消息展示均为带索引的 `WHERE` 点查；分析为 `GROUP BY`。
- 外键在应用中**确实开启**（`pragma foreign_keys = ON`）。
- **三表职责**：`messages`=唯一消息真相源；`agent_events`=实时流（WS）；`agent_trace`=观测日志。坏冗余仅 `task_steps.tool_calls_json`。
- **外键策略**：`step_id`/`plan_id` 改为**非外键索引列**（迁移框架 + 历史数据 step_id 无对应行使然）。
- **写入点（★关键）**：在 **web server 事件监听器**（`agent-service.ts` 订阅 `tool_start/tool_end`），**不在 core `agent-loop`**；须放宽直连守卫以满足 G4。
- **迁移（★关键）**：**不能只靠迁移 RENAME**——基础 DDL 每次启动重建旧表会冲突；必须改基础 DDL 直接建 `tool_calls`，迁移仅 DROP 孤儿旧表 + 从 `agent_trace` seed。`session_id` 须在基础 DDL 建好（原表无此列）。
- **清理范围**：除 `agent-service.ts` 两处外，还须移除 `session-manager.ts:1106`（updateTaskStep 写入）与 `chat.ts:62`（前端类型）；并改 `getTaskToolCalls`/`batchInsertToolCalls` 的 SQL 字符串 `task_tool_calls`→`tool_calls`。
- **现实字段值**：`message_id`/`duration_ms` 落地后多为 NULL/0（事件未携带），属可接受。
