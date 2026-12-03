# 墨坊自主运行（Autonomy）技术设计

> 状态：草案 v1（2026-11-22）
> 关联：`requirements.md`（需求）、`development-plan.md`（开发计划与进度）
> 规范遵循：`docs/design/design-conventions.md`（Mermaid 架构图 / TS 接口 / 表格数据模型）

---

## 1. 设计原则

1. **非侵入（Non-invasive）**：只新增文件，不改既有文件行为。唯一的接入点是服务启动处的 flag 保护接线（≤5 行）。复用墨坊能力一律通过 import 公共 API，禁止修改被复用模块。
2. **便宜层决策，昂贵层思考**：确定性代码负责"什么时候该想"（调度、差分、闸门），LLM 只负责"想"（分诊、心跳轮、复盘）。永远不让 LLM 做变化检测。
3. **默认沉默（Silence by default）**：自主轮的输出默认只有数据库和日志；联系用户是显式动作（通知/消息），且受预算约束。
4. **失败安全（Fail-safe）**：调度器是唯一不允许挂掉的组件——catch 全吞、finally 重调度、watchdog 兜底。任何单轮失败不影响下一轮。

## 2. 非侵入接入策略（最关键的架构决策）

### 2.1 三级触碰分类

| 级别 | 内容 | 例子 |
|---|---|---|
| ✅ 纯新增 | 本模块的全部代码文件 | `packages/core/src/runtime/autonomy/**`、`packages/web/server/src/services/autonomy-service.ts` |
| 🔵 只读复用 | import 公共 API 调用，不改动被调用方 | `AgentLoop.run()`、`ToolRegistry.getDefinitions()`、`memoryRetriever`、通知路由、`usage_stats` 查询 |
| 🟡 唯一接入点 | 服务启动接线，flag 保护，可整段复制/删除 | `web/server/src/index.ts` 末尾加 `if (autonomyConfig.enabled) { startAutonomy(deps) }` |

**禁止事项**：不修改 `agent-loop.ts` / `session-manager.ts` / `system-prompt.ts` / `permission-policy.ts` / `agent-service.ts` 的任何一行。

### 2.2 数据隔离：独立 `autonomy.db`

不往 `sessions.db` 加表（那需要动 `session-manager.ts` 的迁移）。自主模块建自己的 SQLite：

```
~/.mofang/autonomy.db
├─ tick_runs        每轮心跳记录
├─ goals            目标
├─ sensors          传感器配置与状态
├─ sensor_events    变化事件与分诊结果
├─ strategy_notes   周复盘产出
└─ meta             模块自身配置（开关、预算、间隔、免打扰）
```

独立 DB 附带两个好处：① 不与 sessions.db 竞争写锁；② 整个模块删库即摘除。

### 2.3 三项"看似要改其实不用改"的替代方案

| 原方案（需改既有文件） | 非侵入替代 |
|---|---|
| 改 `system-prompt.ts` 加 TICK Handling 段 | 心跳轮在请求消息数组里**追加一条 system 段**（OpenAI 协议允许多条 system 消息），提示词资产全部放在本模块内 |
| 改 `session-manager.ts` 加 reminders 表 | reminders 属于 autonomy.db（`reminders` 表），提醒工具注册进本模块自己的 ToolRegistry 实例 |
| 改 `agent-service.ts` 的队列 | 自主模块自建独立轻量队列（单 lane），不与既有会话队列共享；跨系统协作（如 wake 事件进入既有会话）通过调用既有公共入口 API 完成 |

## 3. 总体架构

```mermaid
flowchart LR
  subgraph 便宜层["便宜层（确定性代码，零 LLM）"]
    S1["传感器: file-watch"]
    S2["传感器: webpage-diff"]
    S3["传感器: rss / command / git"]
    SCHED["Scheduler 唤醒合并器"]
    GATE["两段式闸门<br/>差分→变化事件"]
  end
  subgraph 昂贵层["昂贵层（LLM，稀疏唤醒）"]
    TRI["语义分诊<br/>ignore/record/notify/wake"]
    TICK["心跳车道 tick-lane<br/>免费模型+只读工具+自评"]
    LOOP["Agent 循环完整唤醒<br/>(复用 AgentLoop.run)"]
    REF["周复盘"]
  end
  S1 & S2 & S3 --> GATE --> TRI
  TRI -->|ignore| DB[("autonomy.db")]
  TRI -->|record| DB
  TRI -->|notify| NC["通知中心(复用)"]
  TRI -->|wake| LOOP
  SCHED -->|TICK 输入| TICK
  SCHED -->|到期| R["reminders 物化"]
  TICK -->|需要完整处理| LOOP
  LOOP --> OUT["输出路由：<br/>沉默/记忆/通知/消息"]
  DB -.->|上下文注入| TICK
  REF -.->|strategy_note 注入| TICK
```

### 3.1 唤醒合并（Scheduler 的核心逻辑）

下次唤醒时刻 = **min**(队列待处理 → 0ms, 心跳间隔, 下一个到期提醒, 最近的传感器检测到期点)。用单一 `setTimeout` 实现，每次重算；所有长睡眠 `Math.min(delay, 2_147_000_000)` 分段（Node setTimeout 超 24.8 天溢出）。

优先级阶梯（从高到低）：用户消息 0ms > 后台消息 0ms > 开关关闭=不排程 > 免打扰时静默排程 > 心跳间隔（受 D3 自适应调整）> 空闲默认。

## 4. 模块目录规划（全部为新增文件）

```
packages/core/src/runtime/autonomy/
  ├─ index.ts               对外唯一出口：startAutonomy(deps) / stopAutonomy()
  ├─ scheduler.ts           唤醒合并器（纯逻辑，可单测）
  ├─ tick-lane.ts           心跳车道：TICK 输入、上下文组装、模型路由、自评解析
  ├─ prompts/
  │   ├─ tick-handling.ts   TICK Handling 系统段（追加式，不改 system-prompt.ts）
  │   ├─ triage.ts          语义分诊提示词
  │   └─ reflection.ts      周复盘提示词
  ├─ sensors/
  │   ├─ types.ts           Sensor 接口与公共类型
  │   ├─ file-watch.ts      chokidar（OS 级事件）
  │   ├─ webpage-diff.ts    条件 GET + 正文抽取 + 内容哈希
  │   ├─ rss.ts
  │   ├─ command.ts         万能逃生舱：定时跑命令对比 stdout
  │   └─ git-repo.ts
  ├─ triage.ts              分诊执行器
  ├─ goals.ts               目标存储 + create_goal/update_goal/pause_goal 工具定义
  ├─ reminders.ts           提醒存储 + create_reminder 工具定义
  ├─ reflection.ts          周复盘 pipeline
  ├─ capability-card.ts     能力卡片 + 边界卡片生成（只读复用 usage_stats/tool_calls/trust_grants）
  ├─ store.ts               autonomy.db（better-sqlite3 独立文件 + 自迁移）
  └─ budget.ts             自主预算与免打扰策略（纯逻辑，可单测）

packages/web/server/src/services/autonomy-service.ts
  └─ 接线层：组装 deps（AgentLoop 构造器、ToolRegistry 实例、通知路由、config 读取）、
     挂 WS 推送、暴露 admin 路由（/api/autonomy/*：状态/急停/面板数据/周复盘触发）
```

依赖注入是关键：`startAutonomy(deps)` 接收墨坊既有能力的**引用**（由接线层组装传入），autonomy 内部只依赖接口，不 import 墨坊内部路径之外的任何东西——保证墨坊重构时本模块只在接线层一处适配。

## 5. 核心接口定义

```ts
/** 传感器统一接口（便宜层，禁止调用 LLM） */
interface Sensor {
  id: string
  kind: 'file-watch' | 'webpage-diff' | 'rss' | 'command' | 'git-repo'
  config: Record<string, string>          // kind 相关参数（路径/URL/命令…）
  pollIntervalMs: number                  // file-watch 忽略此字段（OS 事件驱动）
  /** 返回 null=无变化；返回事件=有变化（含人类可读摘要与机器 diff 摘要） */
  check(lastState: SensorState | null): Promise<ChangeEvent | null>
}

/** 语义分诊结果 */
type TriageResult = {
  action: 'ignore' | 'record' | 'notify' | 'wake'
  summary: string        // 一行人类可读摘要
  importance: 0 | 1 | 2  // 0 无关 / 1 一般 / 2 重要
}

/** 心跳轮上下文组装输入 */
interface TickContextInput {
  activeGoals: Goal[]
  recentAutonomy: TickRunSummary[]     // 最近 N 轮摘要（防重复劳动）
  memoryRecall: string                 // 复用 memory-retriever，按"心跳"意图召回
  strategyNote: string | null          // 最近一次周复盘的策略笔记
  capabilityCard: string               // 能力自知（§8）
  boundaryCard: string                 // 边界自知（§8）
}

/** 自主轮末自评（模型输出契约，解析失败按 none 处理） */
type TickVerdict = { value: 'high' | 'low' | 'none'; reason: string }

/** 唤醒决策（scheduler 纯函数） */
function computeNextWake(now: Date, s: SchedulerState): { atMs: number; reason: string } | null
```

## 6. 心跳车道（tick-lane）设计要点

> **⚠ 审计修正（2026-11-22 开工前）**：原设计"复用 AgentLoop.run()"**被否决**。原因：① `agent-service.ts:1617` 明文硬约束"所有 AgentLoop 经注册表创建，禁止业务代码散落 new AgentLoop"；② AgentLoop 与 session-manager/HITL 门/计划执行深度耦合（4518 行），心跳场景不需要。**改为 tick 车道自研 mini ReAct 循环**（约 150 行：`provider.chat()` 流式 + 自建 `ToolRegistry` 实例执行）——不触碰 agent-registry 约束、无 HITL 挂起风险、非侵入性更强。这不算 §2.10 的"平行重复实现"：tick 车道是无会话持久化、无 HITL、无计划模式的受限通道，与用户主循环职责不同。

1. **执行内核**：`provider.chat(messages, options)`（流式 generator）+ 自建 `ToolRegistry`（只注册白名单工具）执行 tool_calls，最多 6 轮工具循环后强制收尾。复用 `Message`/`ChatOptions` 既有类型，`ChatOptions.signal` 支持 watchdog 中止。
2. **模型路由**：**必须走 `configStore.load()` 公共 API**——`~/.mofang/config.json` 的 providers 有数组/Record 双形态且 apiKey 可能加密（`config-persistence.ts:111` 注释明示），裸读文件会拿到密文。筛选 `mobridge-*` 前缀 provider（`createProvider(id, apiKey, model, baseURL)` 构造），全部不可用时回退链（免费→最便宜付费→暂停心跳并通知）。每轮记录实际使用的 provider/model 到 `tick_runs`。
3. **工具白名单（只读子集）**：用 core 已导出的工具工厂（`createFileTools`/`createSearchTools`/`createGitTools`/`createWebTools`/`createProcessTools` 等，`core/src/index.ts:34-40` 全部导出）构造**独立 ToolRegistry 实例**，只注册白名单内工具——`requiresApproval` 工具根本不进注册表，从结构上杜绝 HITL 挂起（比"执行时跳过"更干净）：
   `read_file, glob, grep, git_status, git_diff, git_log, web_search, web_fetch, browser_extract, search_history, user_preference, project_detect, env_check, process_list, image_describe, image_info` + 本模块 `create_reminder, create_goal`（M2/M4 加入）。
4. **上下文组装**：TICK 输入 = `TICK <本地时间戳>`；系统段 = 既有 `buildSystemPrompt` 产出（import 调用，不修改）+ 本模块追加的 TICK Handling 段（见 §9.1）。心跳会话固定标识 `__autonomy__`，历史由本模块自行裁剪（保留最近 K 轮），不依赖墨坊会话管理。
5. **自评解析**：提示词要求模型在最终回复末尾输出 `<!--tick-verdict {"value":"...","reason":"..."}-->`；正则提取，提取不到按 `none` 落库。
6. **输出路由**：心跳轮的纯文本默认"私有"（只进 `tick_runs.note`）。要触达用户必须走显式动作：`notify_user` 工具（M2 加入，进通知中心，受预算约束）。通知写入复用 `getSessionManager().addNotification()`（session-manager.ts:1831 公共 API，sessionId 传 `__autonomy__`）。

## 7. 传感层设计要点

| 传感器 | 检测策略 | 成本控制 |
|---|---|---|
| file-watch | **Node 原生 `fs.watch` + `{recursive:true}`**（Windows/macOS 原生递归事件，零新依赖——core 无 chokidar，加依赖违反非侵入；Linux 仅单层递归，墨坊 Windows 优先可接受，见 §13 审计#2） | 零轮询；事件合并去抖（500ms 窗口） |
| webpage-diff | 条件 GET（If-None-Match/If-Modified-Since）→ 304 则无变化；200 则正文抽取（去脚本/样式/导航）→ 哈希对比 | 无条件头站点退化为定时抓取；抽取后哈希避免版式噪声误报 |
| rss | 拉 feed 对比 guid 集合 | 最便宜的"订阅" |
| command | 定时执行用户命令、对比 stdout 哈希 | 万能逃生舱：任何 API/CLI 都能接入；超时与输出截断保护 |
| git-repo | `git fetch` + `rev-list` 计数对比 | 只在配置的仓库上运行 |

两段式闸门：`check()` 是纯确定性对比（免费）；返回变化事件后才调一次分诊 LLM（便宜）。分诊与唤醒分离（REQ-B3~B6）。

失败退避：连续失败 ≥3 次 → 间隔 ×2 递增（上限 24h）→ 成功后恢复；所有轮询间隔加 ±20% 抖动防同步风暴。

## 8. 能力自知与边界自知（回应"知道能做什么/可以做什么"）

**能力卡片**（capability-card.ts，每次心跳组装时生成）：
- 数据源（全部只读复用）：`tool_calls` 表近 30 天各工具成功率、`usage_stats`、autonomy.db 的约束记忆（如"webpage-diff 对某站点恒超时"）
- 渲染成短文本注入心跳上下文：

```text
[能力卡片]
你当前可用工具（自主车道）：read_file/glob/grep/.../create_reminder
近期表现：web_search 成功率 92%；browser_extract 在需要登录的站点常失败（3/5）
已知约束：自主车道禁止写文件与执行命令；对 github.com 的差分检测曾连续超时
```

**边界卡片**（boundary-card.ts）：
- 数据源：permission-policy 的风险分级结果（import 调用只读查询）、`trust_grants`、autonomy 预算余量、免打扰状态
- 渲染示例：

```text
[边界卡片]
自主车道只能使用只读工具；写操作会交给用户审批（用户可能不在，尽量少发起）。
今日主动通知预算剩余 7/10；当前免打扰时段内通知将降级。
你自立的目标需要用户确认后才会激活。
```

这两张卡片是"知道自己能做什么/可以做什么"的机制化——模型每次醒来都带着对自身能力与边界的准确认知做决策，而不是靠提示词幻想。

## 9. 提示词资产（全部放本模块，追加式注入）

### 9.1 TICK Handling 段（追加到心跳轮 system 段末尾）

```text
## TICK Handling（自主心跳轮专属规则）
TICK 只代表时间流逝，不是用户消息。没有固定任务——你可以保持沉默、检查目标进展、
使用工具做一件小的维护动作、记录一条观察，或通知用户（受预算约束）。
不要把旧消息当新请求。判断要不要行动的依据：活跃目标 > 到期提醒 > 传感器事件 >
记忆中的未完事项 > 沉默。
行动前先看[边界卡片]：不在白名单内的动作不要尝试。
最终回复末尾必须追加一行自评注释：
<!--tick-verdict {"value":"high|low|none","reason":"一句话"}-->
value=high 表示本轮对用户或目标产生了实际价值；none 表示本轮只是待命。
```

### 9.2 语义分诊 prompt（要点）

输入：传感器 id/kind + 变化 diff 摘要 + 该传感器的历史分诊上下文。输出强制 JSON：
`{"action":"ignore|record|notify|wake","summary":"...","importance":0|1|2}`。
规则示例：文件监视中"用户自己保存的文件"→ignore；"新增未知进程写入系统目录"→notify/wake。

### 9.3 周复盘 prompt（要点）

输入：本周 tick_runs 聚合 + 目标进展 + sensor_events 统计 + 成本数据。
输出三段：①`strategy_note`（≤300 字，下周心跳的行为策略）②`proposals[]`（每个提案含类型：调间隔/增删传感器/建暂停目标/清理记忆，标注是否需用户确认）③本周价值摘要（轮数/有价值轮数/花费）。

## 10. 关键时序

### 10.1 一次网页变化 → 用户通知

```mermaid
sequenceDiagram
  participant W as webpage-diff传感器
  participant T as 分诊
  participant N as 通知中心(复用)
  participant DB as autonomy.db
  W->>W: 条件GET→200+新哈希(免费)
  W->>T: ChangeEvent(diff摘要)
  T->>T: LLM分诊(1次廉价调用)
  T->>DB: sensor_events落库(action=notify)
  T->>N: 通知(标题+一行摘要)
  Note over N: 受每日预算/免打扰约束
```

### 10.2 一次普通心跳 → 沉默

```mermaid
sequenceDiagram
  participant S as Scheduler
  participant L as tick-lane
  participant A as AgentLoop(复用)
  participant DB as autonomy.db
  S->>L: TICK 输入+上下文(免费模型)
  L->>A: run()(只读工具白名单)
  A-->>L: 无输出/仅内部记录
  L->>DB: tick_runs{verdict:none}
  L->>S: 自评none×5→间隔拉长一档
  Note over S: 用户全程无感知
```

## 11. 安全与边界

| 风险 | 对策 |
|---|---|
| 心跳烧钱失控 | 免费模型优先 + 沉默优先 + 自适应拉长间隔（D2）+ 成本实时落库可见 + 付费模型使用量告警阈值 |
| 事件风暴（传感器大量触发） | 抖动/退避/单传感器检测并发 ≤4/分诊按 importance 排队/预算降级 |
| 自主轮卡死在审批 | 白名单工具全部 `requiresApproval=false`；白名单外自动跳过；watchdog 5 分钟兜底 |
| 自立目标泛滥 | origin=self 一律先确认（REQ-C2）；面板可暂停/删除；每周复盘会主动提议清理 |
| 记忆污染（心跳写入低质记忆） | 心跳轮记忆写入走独立命名空间 + 每周复盘清理提案；复用墨坊 memory-behavior 门禁开关 |
| SQLite 锁竞争 | 独立 autonomy.db 文件；单写连接；读多写少 |
| 免打扰/预算绕过 | budget.ts 纯函数集中实现，所有输出路由必须过它（单一出口） |

## 12. 参考来源

- 白龙马 v2.2.156 实测与源码：`src/runtime/consciousness-loop.js`（307 行循环）、`src/ticker.js`（109 行自调节奏）、`src/runtime/agent-host.js`（每轮编排）、`src/memory/*`（识别/整合/召回）；调研全文见 `G:\1_java\front\BaiLongma\自主运行架构解析-供墨坊参考.md`
- 墨坊现状实探（2026-11-22）：`agent-loop.ts`（ReAct 循环）、`agent-service.ts`（会话队列）、`session-manager.ts`（SQLite）、`permission-policy.ts`（HITL）、通知体系（notifications 表 + Electron Notification）
- 工程惯例：Node fs.watch recursive（Windows/macOS 原生递归）、HTTP 条件请求（RFC 7232）、EARS 需求语法

---

## 13. 开工前审计记录（2026-11-22）

对照墨坊真实代码逐一核实集成点后的发现与修正：

| # | 发现 | 修正 |
|---|---|---|
| 1 | `agent-service.ts:1617` 硬约束"所有 AgentLoop 经注册表创建，禁止散落 new AgentLoop"；AgentLoop 与 session/HITL 深耦合 | ~~复用 AgentLoop.run~~ → tick 车道自研 mini ReAct 循环（provider.chat + 自建 ToolRegistry），§6 已重写 |
| 2 | core 依赖无 chokidar；新增依赖 = 改 package.json = 违反非侵入 | file-watch 改用 Node `fs.watch{recursive:true}`（Windows 原生递归） |
| 3 | OQ-5（通知写入 API）**已确认解决**：`session-manager.ts:1831 addNotification({sessionId,level,title,body})` 公共可调，无 FK 约束 | 通知路由直接复用，sessionId=`__autonomy__` |
| 4 | providers 双形态（数组/Record）+ apiKey 可能加密（config-persistence.ts:111） | 模型路由必须走 `configStore.load()`，禁止裸读 config.json |
| 5 | CONVENTIONS.md 三铁律（类型归 types/、常量归 constants、配置归 config）与非侵入冲突 | 折衷：共享类型放 `core/src/types/autonomy.types.ts`（新增文件）；常量/默认配置放**模块内** constants.ts / config.ts（不动共享文件），理由记录于此 |
| 6 | CONVENTIONS：禁止空 catch；单文件 ≤600 行、函数 ≤80 行；TS camelCase + SQL snake_case 仅限行映射 | scheduler 吞异常必须 logger.warn（logger 经 deps 注入，web/server 统一 logger 适配）；全部代码按此规约执行 |
| 7 | 接线点确认：`createApp(): {app, httpServer}` 返回 Express 实例 | index.ts 接线可同时注册路由与启动调度，app.ts 零改动 |
| 8 | core 无统一 logger（web/server 有 `./logger.js`） | core 引擎通过 `AutonomyDeps.logger` 注入日志接口，服务层适配 server logger |
