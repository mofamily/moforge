# 项目长期记忆 — 墨坊/MoForge (ai-coding-tool)

## 定位/双栈
- 类 Claude Code 本地 AI 编程助手 Agent；练手+学 Agent 设计（Java+Web 背景），非商业交付。
- 双栈=实现语言维度：TS 版=全栈(core+Vue+server+CLI+桌面)框架验证；Java 版=同架构对照。最终目标桌面 .exe、数据全本地、隐私优先；Web 是中间形态。
- 模型：云端(通义/DeepSeek/智谱/OpenAI)+本地(Ollama)双支持。

## 命名与数据目录铁律(2026-09-17 定名，2026-12-03 全量收口 MoForge)
- 正式名 墨坊/MoForge；品牌唯一来源 packages/web/src/config/brand.ts BRAND。
- 现名数据目录 ~/.moforge(core/src/config/data-dir.ts dataPath())；三级回退 ~/.mofang → ~/.ai-coding-tool（OLD，均勿删）。规则文件 .moforgerc(回退 .mofangrc/.aitoolrc/.cursorrules)。localStorage mofang-config/mofang-sessions（现值保留，兼容非临时命名）。环境变量 MOFORGE_*（回退 MOFANG_* → AI_TOOL_*）。
- 包名 @moforge/*（原 @ai-tool/* 已全量作废）；三栈目录 moforge-ts / moforge-java / moforge-deepagent；工作区根目录 jzWorkBuddy 刻意保留（会话记忆绑定）。
- 改名铁律：规则文件/localStorage键/数据目录/加密盐=磁盘持久数据，一律新名+旧名回退/迁移，禁止直接替换。家族协议值 FAMILY_PRODUCT_ID="mofang"、@mofamily/kernel 作用域是跨产品契约，保留不改。

## 红线(不可逾越)
- AI 绝不自动 git/install/build；依赖/core 重建由用户跑 pnpm --filter @moforge/core build + pnpm run dev:web。
- 安全：SSH 隧道拦截/rm -rf 防护/凭证读保护/credentials 过滤必须保持。

## 产品取向与设计原则
- 好用优先，不追 token 经济；不砍上下文/规划/LLM 调用。RAG：用户认为仅在需要知识库/历史时才检索。
- 意图/规划判定权归 LLM：决策门 web/server/src/services/agent-service.ts 取 intent.requiresPlan(LLM 唯一权威)；禁止关键词启发式与 LLM 判断做 && 否决规划。

## 构建与运行
- pnpm monorepo；跨包依赖 workspace:*。淘宝源停用，用 registry.npmmirror.com。
- `pnpm run dev` 跑 CLI（非网页）；网页前端+后端用 `pnpm run dev:web`（predev 钩子先 build:core 重建 TS core dist，再起 Vite 1421 + tsx server 3001）。配置 ~/.moforge/config.json（旧 ~/.mofang/~/.ai-coding-tool 回退）。
- 改 core 必须重建 dist：新增公开符号须确认 dist 含该符号，否则运行期 is not a function / 接口 500。

## 前端版本
- V3 默认：index.html→src/main-v3.ts→AppV3.vue(终态三栏)。功能以 V3 为准。

## 总结与渲染铁律(#41/#42/#70)
- 总结必须先回答用户问题带实质产出；过程统计仅作附加计数。
- 三条总结链路改其一必查其三：① plan 模式 task_done(agent-service.ts)；② 每轮 round_summary(core summarizeRound)；③ 前端兜底 buildSimpleSummary(useAgent.ts)。
- #70 条件式 B+A：本轮工具次数>0 走 A 调 LLM；0 工具纯问答走 B。判据=客观「有无过程」。

## DB 模型与落库(#40/#42)
- DB 位于数据目录（~/.moforge 优先，旧 ~/.mofang/~/.ai-coding-tool 回退）的 sessions.db。时间戳 UTC(北京+8h)。
- messages 列含 plan_id；字段双轨：StoredMessage 驼峰 / DB 下划线；tool_calls 须同 tool_results 成对落库否则孤儿。

## 本机坑与 EOL 铁律(跨会话)
- Bash shell shim 损坏→用 Python/Node 绝对路径+Grep/Read 工具。多改同文件走 Python 整文件原子写+写后回读断言。
- 行尾逐文件按字节探测，禁止按目录一刀切（web/src/** 内部混合无规律）。写前重新探测，写后回读断言。
  - CRLF 已知：ChatPanelV3.vue、activity.ts、TaskSummaryCard.vue、ws.ts、ContextMenu.vue、前端 .vue 等。
  - LF 已知：agent-loop.ts、session-manager.ts、agent-service.ts、useAgent.ts、SettingCard.vue、docs/**、.workbuddy/memory/YYYY-MM-DD.md。
  - MEMORY.md=CRLF；docs markdown=LF；CRCRLF 异常文件(routes/session.ts)用单行锚+显式 \r\r\n。
- Vue 3.5 陷阱：v-if 直接读 $slots→null；正解 computed(() => !!useSlots().header)。
- 验证标准：tsc 才是真实类型检查；vue-tsc 余量告警为基线债，dev:web 经 esbuild 不阻断。

## 用户问题处理工作流(固定三步闭环)
1. 登记：docs/dev/V3问题排查与修复登记.md 总览表(带时间)+章节，全局连续编号 #1..#N。
2. 排查修复：读码定位根因→改码(守红线)→tsc 验证。
3. 回写：章节标已解决+追加 .workbuddy/memory/YYYY-MM-DD.md 日志。

## 文档路径单源铁律
- 所有文档写工作区根 docs/：主文档=docs/dev/V3问题排查与修复登记.md，归档=docs/历史归档/，日志=docs/dev/开发日志/。严禁再写 ai-coding-tool-ts/docs/。
- 后续登记从 #210 起（#194~#196 为补登重编号）。

## 近期修复关键铁律
- #197 模型窗口元数据：数值只能来自接口(百炼 GET dashscope/models)，禁止推断；优先级 override>official>runtime>兜底档位(默认131072)。
- #198 core 重建约定：禁止改 package.json build 脚本清账本；AI 只提示用户清 tsconfig.tsbuildinfo/跑脚本，不代跑。
- #199~#204 UI 布局：轨迹=中栏标题行按钮切换全宽视图(traceView.ts 单例)；执行流过程区一律 v-if 懒挂载禁 v-show 常驻；统计写「模型调用 N 次」。
- #205 messages.plan_id：plan 晚于消息落库，禁止 addMessage 传 planId/ saveSession 全量回填，一律 linkMessagesToPlan() 单列 UPDATE；历史数据不回填(用户决策)。
- #206~#209：右栏轨迹 tab 移除；trace 事件须进 recordSegments；267 轮全量 v-show 致卡死，改 v-if。
- #210(2026-11-09)：前端历史加载上限——对话/轨迹/会话列表只渲染最近 N 条(N=historyMessageLimit/ historyTraceLimit/ historySessionLimit，默认20/20/50)，超出去「加载更多」+总量统计；TracePanel「收起慢」真因=procExpanded 非 reactive，改 reactive 修复。

## 默认值改动铁律(#217)
- 改 `settings.ts` 默认对象**不等于生效**：`loadFromServer()` 用 `{...settings.value, ...data}` 让服务端 `/api/config` 与 localStorage 覆盖默认，用户本机 `~/.ai-coding-tool/config.json` 可能存着旧值。改默认值后必须同步检查/迁移该配置（可带备份直接改 3 个数值）。
- **禁止在 `loadFromServer` 里调 `saveToServer()` 做迁移**：启动流程末尾 `providers[].apiKey` 已被清空，`saveToServer` 会 PUT 全量 settings，有清空用户 API Key 的风险。
- 截断/分页的 cap 只能加在「展示」环节，不能加在搜索/过滤的数据源上，否则搜索范围被一起砍掉。
- 聊天记录跳转 `scrollToMessage` 依赖 `[data-mid]` 在 DOM 中；面板按 `['user','assistant']` 取最近 N、对话区按全部角色取最近 N（含 system），两者集合不重合，跳转前须先扩 `msgLoadMore` 保证目标已渲染。

## 其它演进(指针)
- 沙盒隔离(可插拔多后端,默认policy)、RAG(#77)、子代理+多模态(#D/#E)已实现；API Key 持久化(#98)走磁盘+掩码；上下文校准(#59)。详见 git 历史与 docs。

## 配置双写入方铁律(#227)
- `~/.moforge/config.json`（旧 ~/.mofang 回退）有两个写入方且 schema 不同：web/桌面端 `providers` 是**数组**+apiKey **明文**（目录 0700/文件 0600），core/CLI 是 **Record**+**密文**。写入必须「按磁盘既有形态与编码原样回写」（core 已加 providersFormat/encryptKeys 探测），禁止各写各的——否则服务端 mergeProviders 取到空数组，自定义 provider 全丢。
- core `configStore.save` 已改 tmp+fsync+rename + 写前 .bak 轮转 + 回读比对；`load` 解析失败会保留 `config.corrupt-<ts>.json` 并优先用 `.bak` 恢复（不再静默当默认值）。服务端 saveConfig 同样有 .bak 与降级直写。
- 桌面端外链一律经 `shell.openExternal`：`setWindowOpenHandler` deny + `will-navigate` 跨源拦截（挂在 `web-contents-created`，只挂一次）+ 协议白名单 http/https/mailto。退出有 20s 看门狗 `app.exit(0)`。
- **隔离测试铁律**：不得用运行期改 `process.env.USERPROFILE` 的方式隔离（vitest worker 内不生效，会读写真实 `~/.moforge`）；必须「进程启动注入 HOME + 写前断言数据目录落在临时目录内，否则中止」。

## 工具返回预算铁律(#238)
- `search_history` 的动态预算必须 token-aware：字符硬封顶只作第一道闸，真正的窗口余量来自 `ToolContext.contextBudget`（AgentLoop 注入调用前 activeMessages 的 countTokens）。新增「会返回长文本」的工具必须同样在生成结果前按余量收缩，不能等入窗后靠 trimMessages() 整条丢弃。
- `ToolContext` 的可选字段缺失时工具回退旧行为；`maxTokens*0.85 - currentTokens - 512` 与 AgentLoop 阈值同口径。

## 持久化与终态铁律(#244~#255, 2026-11-29)
- 派生数据（执行流/轮末总结/通知历史/助手正文）落库权必须收回服务端或做增量兜底；禁止「前端在终态时一次 POST」作为唯一写入点。服务端生成的数据生成即落库，前端 POST 仅兜底。
- 关键写必须检查 res.ok，DB 写错必须冒泡成 5xx，禁止 void + catch {} 双重静默；重试只用于 5xx/网络，4xx 直接失败。
- /task-state 查询失败必须带 queryFailed，看门狗/自愈写回都必须跳过；「查询失败」≠「任务已结束」。
- 主动关闭 WS 不发假 close；终态统一走 finalizeRunTerminal()，send/resume 禁止各写一份；timer 按 assistantId 存 Map，不共享单例。
- HITL wait 必须有可配置硬上限；取消 POST 失败必须保留运行态并提示，不能假装已取消。
- 长流过程区按 rAF 节流，不能每 chunk 全量 O(n) 重建；reconnectAttempts 在握手成功后清零。
