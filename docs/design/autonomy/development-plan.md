# 墨坊自主运行（Autonomy）开发计划与进度

> 状态：v1（2026-11-22）
> 关联：`requirements.md`（需求 EARS 条目）、`design.md`（技术设计）
> 使用方式：每个任务都是可勾选的 checklist；完成一项勾一项，并在文末"进度日志"补一行记录。

---

## 0. 环境与纪律（开工前必读）

- [x] ~~阅读并确认三份文档无理解偏差~~ 2026-11-22 完成开工前审计，发现与修正见 `design.md §13`
- [x] 确认非侵入红线：除 `web/server/src/index.ts` 的 flag 接线外禁止修改任何既有文件；复用一律 import 公共 API（接线点已核实：`createApp()` 返回 `{app, httpServer}`，路由可在接线处注册，app.ts 零改动）
- [ ] 确认墨坊既有纪律：改 core 必须重建 dist（tsc）；AI 不自动 git/commit；**每批代码后必须 `tsc --noEmit` 验证零新增错误**（CONVENTIONS §4）
- [x] CONVENTIONS 三铁律适配确认：共享类型 → `core/src/types/autonomy.types.ts`（新增文件）；常量/默认配置 → 模块内 `constants.ts`/`config.ts`（不动共享 constants.ts/default-config.ts，折衷理由见 design.md §13#5）；禁止空 catch（scheduler 吞异常必须 logger.warn）；单文件 ≤600 行、函数 ≤80 行；TS camelCase、SQL snake_case 仅限行映射
- [ ] 确认 `~/.mofang/config.json` 中已存在墨桥写入的 `mobridge-*` provider（tick 车道的模型来源，**必须经 `configStore.load()` 读取**——providers 双形态+apiKey 可能加密），并实测其是否支持 function calling（见 OQ-1）
- [x] ~~autonomy.db 数据目录~~ 直接复用 core 导出的 `dataPath("autonomy.db")`（data-dir.ts 公共 API，零新代码）

## 1. 里程碑总览

| 里程碑 | 内容 | 对应需求 | 预估 | 依赖 |
|---|---|---|---|---|
| M1 心跳地基 | 调度器 + 心跳车道 + 数据层 + 接线 + 急停 | REQ-A1~A6, F1, F2, F4 | 1~2 天 | 无 |
| M2 提醒 | create_reminder 工具 + 精确唤醒 | REQ-A7 | 1~2 天 | M1 |
| M3 传感分诊 | 传感器框架 + file-watch/webpage-diff + 两段式闸门 + 语义分诊 | REQ-B1~B9 | 3~4 天 | M1 |
| M4 目标系统 | goals 表 + 工具 + 上下文注入 + 自立目标确认流 | REQ-C1~C5 | 2 天 | M1 |
| M5 自评与复盘 | 轮末自评 + 自适应间隔 + 周复盘 + 能力/边界卡片 | REQ-D1~D5, E1~E3 | 2~3 天 | M1（M3/M4 增强其价值） |
| M6 体验与打磨 | 面板/digest/预算 UI/桌宠联动/文档更新 | REQ-F3, F5, D5 | 按需 | 全部 |

推荐实施顺序：**M1 → M2 → M3（最小集：只做 file-watch + webpage-diff 两个传感器）→ M4 → M5 → M3 补齐其余传感器 → M6**。M3/M4 可并行。

## 2. M1 心跳地基（1~2 天）

> 审计修正：执行内核改自研 mini ReAct（provider.chat + 自建 ToolRegistry），**不走 AgentLoop**（理由见 design.md §6/§13）；模型路由走 `configStore.load()`；接线处同时注册路由（app 返回 Express 实例）。

- [x] `packages/core/src/types/autonomy.types.ts`：共享类型（AutonomyDeps/TickRunRecord/GoalRecord/SensorRecord/TickVerdict/AutonomyConfigValues 等，CONVENTIONS §1.1）
- [x] `packages/core/src/runtime/autonomy/constants.ts`：模块常量（会话标识 `__autonomy__`、默认间隔、verdict 标记、工具白名单名单——不动共享 constants.ts）
- [x] `packages/core/src/runtime/autonomy/config.ts`：模块默认配置（间隔/watchdog/预算/免打扰默认值）
- [x] `packages/core/src/runtime/autonomy/store.ts`：autonomy.db 建库 + 6 张表迁移（tick_runs/goals/sensors/sensor_events/strategy_notes/meta）+ snake_case 行映射为 camelCase TS
- [x] `packages/core/src/runtime/autonomy/model-routing.ts`：`configStore.load()` → mobridge-* 筛选 → `createProvider()` 构造 + 回退链
- [x] `packages/core/src/runtime/autonomy/scheduler.ts`：`computeNextWake()` 纯函数 + `setTimeout` 分段（24.8 天上限）+ catch 必须带日志 + finally 重调度
- [x] `packages/core/src/runtime/autonomy/prompts/tick-handling.ts`：TICK Handling 段 + 轮末自评 JSON 契约
- [x] `packages/core/src/runtime/autonomy/budget.ts`：每日通知预算 + 免打扰时段判定（纯函数）
- [x] `packages/core/src/runtime/autonomy/tick-lane.ts`：mini ReAct 循环（provider.chat 流式消费 + tool_calls 解析 + 白名单 ToolRegistry.execute + 最多 6 轮）+ TICK 输入生成 + 心跳会话历史裁剪 + 自评解析 + watchdog（Promise.race，默认 5 分钟）
- [x] `packages/core/src/runtime/autonomy/index.ts`：`startAutonomy(deps)` / `stopAutonomy()`（急停持久化到 meta 表）
- [x] `packages/web/server/src/services/autonomy-service.ts`：deps 组装（server logger 适配注入、白名单 ToolRegistry 构建、addNotification 通知路由、configStore 读取）+ `/api/autonomy/*` 路由（状态/开关/急停/tick 历史）
- [x] `packages/web/server/src/index.ts`：**唯一接线**（flag 保护，≤8 行）
- [x] 验证（对应验收 A）：开/关对比主分支行为一致；模拟卡死自动恢复；沉默轮零打扰；tick_runs 落库字段完整


> ✅ **2026-11-22 实现完成**：12 项全部落地并通过验证（core/server tsc --noEmit 双 0 错误；15 个单测全过：调度决策/预算免打扰/自评解析/防御性配置合并）。实现与计划的差异见文末进度日志。

## 3. M2 提醒（1~2 天）

- [ ] `packages/core/src/runtime/autonomy/reminders.ts`：reminders 表（autonomy.db）+ `create_reminder`/`list_reminders` 工具定义（注册进本模块 ToolRegistry 实例）
- [ ] scheduler 支持"下一个到期提醒精确唤醒"（min 合并 + 到期物化为消息进心跳会话）
- [ ] 循环提醒（recurrence）最小支持：daily/weekly
- [ ] 验证（对应 REQ-A7）：设 2 分钟后提醒 → 精确唤醒（误差 <2s）→ 提醒内容作为消息被处理 → 循环提醒下次时间正确

## 4. M3 传感分诊（3~4 天，最小集先只做前两个传感器）

- [ ] `packages/core/src/runtime/autonomy/sensors/types.ts`：Sensor 接口 + SensorState + ChangeEvent
- [ ] `sensors/file-watch.ts`：chokidar + 去抖合并（500ms）
- [ ] `sensors/webpage-diff.ts`：条件 GET → 正文抽取 → 哈希对比（正文抽取库选型见 OQ-2）
- [ ] `packages/core/src/runtime/autonomy/triage.ts` + `prompts/triage.ts`：分诊执行器（强制 JSON 输出 + 解析容错）
- [ ] 调度集成：传感器轮询独立调度（±20% 抖动 + 失败指数退避）+ `computeNextWake` 合并"最近检测到期点"
- [ ] `sensor_events` 落库 + 分诊四动作路由（ignore/record/notify/wake）
- [ ] `add_sensor`/`list_sensors`/`remove_sensor` 工具（add 走通知确认流）
- [ ] （M3 补齐）`sensors/rss.ts`、`sensors/command.ts`、`sensors/git-repo.ts`
- [ ] 验证（对应验收 B）：文件变更/网页变更各造一例；ignore 不打扰；notify 进铃铛；拔网线验证退避

## 5. M4 目标系统（2 天）

- [ ] `packages/core/src/runtime/autonomy/goals.ts`：goals 表 CRUD + `create_goal`/`update_goal`/`pause_goal` 工具定义
- [ ] 自立目标确认流：origin=self → 通知中心确认卡片 → 确认后才 active
- [ ] tick-lane 上下文注入 active goals + 最近进展（REQ-C3）
- [ ] 目标联动：goal 关联 sensor/reminder 随暂停/恢复联动（REQ-C4）
- [ ] 验证（对应验收 C）：建/查/暂停/删全通；重启后目标存活且注入正常；自立目标未经确认不激活

## 6. M5 自评与复盘（2~3 天）

- [ ] 轮末自评解析（`<!--tick-verdict {...}-->` 正则提取 + 容错）落 `tick_runs.verdict`（REQ-D1）
- [ ] 自适应间隔：连续 5 轮 none → 间隔 ×2（上限可配）+ 调整原因落 meta（REQ-D2）
- [ ] `packages/core/src/runtime/autonomy/capability-card.ts`：能力卡片（只读查询 tool_calls 成功率 + 约束记忆）+ 边界卡片（白名单/预算余量/免打扰状态）
- [ ] `packages/core/src/runtime/autonomy/reflection.ts` + `prompts/reflection.ts`：周复盘 pipeline（strategy_note + proposals + 成本摘要）
- [ ] 复盘提案确认流：需确认的提案 → 通知卡片 → 用户批准后由 autonomy-service 执行
- [ ] 验证（对应验收 D）：自评落库；连续 none 间隔自动拉长；手动触发周复盘三段产出完整

## 7. M6 体验与打磨（按需）

- [ ] Web 面板：自主运行状态页（tick 历史verdict/传感器健康/目标列表/预算余量）——复用记忆面板模式
- [ ] digest：日报/周报视图（"离开时它做了什么"，REQ-D5）
- [ ] 桌宠联动：心跳/事件驱动 pet 表情（pet-window 已有，纯增量）
- [ ] 免打扰时段与预算的设置 UI
- [ ] 文档同步：按 design-conventions 更新本目录三文档 + `design/index.md` 索引

## 8. 测试策略

- 纯函数单测（vitest，放 `packages/core/src/runtime/autonomy/__tests__/`）：
  - [ ] `computeNextWake`：队列/间隔/提醒/检测点/开关关闭/24.8 天边界 各分支
  - [ ] `budget`：预算耗尽降级、免打扰窗口边界、跨日重置
  - [ ] 自评解析：正常/缺字段/畸形 JSON/无注释行
  - [ ] 模型路由：mobridge 选择/优先序/全不可用回退链
  - [ ] webpage-diff 哈希与正文抽取（固定样本）
- 集成验证：手动场景脚本（见各里程碑"验证"条目）；墨桥免费模型 tool calling 实测
- 非侵入回归：`autonomy.enabled=false` 时启动服务，对比主分支行为（日志/接口/DB 文件均无 autonomy 痕迹）

## 9. 未决问题（Open Questions）

| # | 问题 | 影响 | 计划 |
|---|---|---|---|
| OQ-1 | 墨桥免费模型是否全部支持 function calling（信封协议强制 JSON，但上游模型能力参差） | tick 车道工具可用性 | M1 开工前实测；不支持 tools 的模型降级为"无工具纯思考 tick"（只允许记录与建议入队） |
| OQ-2 | webpage-diff 的正文抽取选型：自写启发式（去 script/style/nav）vs 引入 Readability 类库 | M3 依赖 | M3 开工前用 10 个真实站点做对比试验 |
| OQ-3 | 心跳会话历史裁剪策略：固定 K 轮 vs 轮摘要压缩 | tick token 成本与连贯性 | M1 先用固定 K=10，M5 复盘时评估 |
| OQ-4 | wake 类事件与既有会话队列的关系：并入用户会话还是独立会话展示 | 用户体验 | M3 时与既有 UI 编排（useAgent.ts）一起定 |
| OQ-5 | ~~通知中心表在 sessions.db，自主通知写它需要走既有公共写入 API~~ **已解决（2026-11-22 审计）**：`sessionManager.addNotification({sessionId,level,title,body})` 公共可调（session-manager.ts:1831），sessionId 传 `__autonomy__` | M1 通知路由 | 已按此实现 |

## 10. 进度日志（每次开发后追加）

| 日期 | 里程碑/任务 | 完成内容 | 关键决策 | 遗留 |
|---|---|---|---|---|
| 2026-11-22 | 规划 | 三份文档建立（需求/设计/开发计划） | 非侵入三级触碰分类；独立 autonomy.db；心跳车道走 mobridge 免费模型 | OQ-1~5 |
| 2026-11-22 | M1 全部 | 12 个文件落地（清单见 §2，全部勾选）：types/autonomy.types.ts、runtime/autonomy/{constants,config,budget,store,model-routing,scheduler,tick-lane,index,prompts/tick-handling,autonomy.test→src/__tests__/}、web/server/services/autonomy-service.ts、web/server/src/index.ts 接线；15 单测全过；双包 tsc --noEmit 零错误 | ①心跳车道自研 mini ReAct（agent-registry 硬约束，design.md §6）②TICK 段经 buildSystemPrompt 第四参数追加注入 ③模型路由 openai 预设+自定义 baseURL ④通知走 addNotification 公共 API ⑤REQ-D2 自适应间隔在 effectiveIntervalMs | OQ-1（墨桥免费模型 tool calling 实测）；M2 提醒未开始 |
| 2026-11-22 | 陷阱发现 | **tsconfig.tsbuildinfo 残留陷阱**：core 构建脚本 `rmSync dist` 删不到 dist 外的 tsconfig.tsbuildinfo，composite 增量误判"文件未变"跳过全部输出 → dist 只剩新文件 → server 侧类型静默变 any（skipLibCheck 吞错）。手动删 tsbuildinfo 重建后修复，同时消除了 server 侧一批"预先存在"的类型漂移错误（TaskStep 导出缺失等同一根因） | 建议 rmSync 同时删 tsconfig.tsbuildinfo 或构建改 `tsc --force`；候选入踩坑手册 | 构建脚本本身未改（非侵入纪律） |

## 11. 变更记录

- 2026-11-22：初版。基于白龙马调研（`G:\1_java\front\BaiLongma\自主运行架构解析-供墨坊参考.md` §15/§16/§17）与墨坊实探拆解为 M1~M6 里程碑与 EARS 需求条目。
