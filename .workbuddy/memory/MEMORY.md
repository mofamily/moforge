# 项目长期记忆 — ai-coding-tool

## 项目定位(用户亲述,2026-07-12)
- 类 Claude Code 的**本地 AI 编程助手 Agent**(能读写文件/跑命令/搜代码,不是聊天机器人)。
- **用户动机**:练手 + 学习 Agent 开发如何设计/实现;用户是 Java+Web 开发,但对 Agent 不熟,希望做出"能帮他写项目"的 Agent。
- **双栈策略**:TS 先写(框架/架构验证,相当于参考答案),Java 后同步(用户想亲手验证 Java 能否同等实现)。两者对照,非历史包袱。
- **最终目标**:桌面安装包(.exe),数据全本地化、隐私优先。Web 版是中间形态,不是终点。
- **模型偏好**:云端(通义/DeepSeek/智谱/OpenAI 等)+ 本地(Ollama)双支持,本地离线优先保隐私。

## 关键约束
- **禁止 AI 自动 git 写操作**(用户强偏好,跨项目生效)。
- 安全是第一红线:SSH 隧道拦截 / rm -rf 防护 / 凭证读保护 / credentials 过滤 必须持续保持。

## 构建与运行(重要,2026-07-13 修正)
- **TS 端 `ai-coding-tool-ts` 是 pnpm monorepo,必须用 pnpm,不是 npm**!目录有 `pnpm-lock.yaml` + `pnpm-workspace.yaml`,`workspace:*` 是 pnpm 原生协议。用 `npm install` 会报 `EUNSUPPORTEDPROTOCOL`,别修 package.json,改用 `pnpm install`。**跨包依赖(`@ai-tool/core` 等)必须写 `workspace:*`**,绝不能写普通版本号(如 `0.1.0`)——否则 pnpm 会当外部包去 npm 源找导致 404;`packages/desktop`、`web/server`、`cli`、`server` 的 `@ai-tool/core` 曾误写 `0.1.0`,已全部改回 `workspace:*`(2026-07-13)。另外:淘宝 npm 源 `registry.npm.taobao.org` 已停用,建议改用 `registry.npmmirror.com`(`pnpm config set registry https://registry.npmmirror.com`)。
- 本机已预装 pnpm 10.13.0(无需安装)。正确命令:`pnpm install` → `pnpm run dev:web`;前端 Vite 1421,后端 Express+WS 3001,浏览器开 1421。
- 配置走 `~/.ai-coding-tool/config.json`(默认 activeProvider=deepseek,需填 apiKey;或用 ollama provider 走本地模型)。

## 当前状态(2026-07-13 更新)
- 代码比开发文档(停在 7/5~7/6)领先约一周;设计文档基本可信,问题在选型不符(zvec→Java 自研 VectorStore)与清单勾选滞后。
- TS 端:核心链路 + RAG + 任务规划 + V2 三栏布局 + Web UI 打磨,85 测试通过。**P0(agent-service.ts:381 漏传 ragService)已修**。Web 端已补:`agent-service.ts` 缺失 API Key 时给出明确提示(#27)、简单任务意图检测跳过 plan 规划(#28);TS 桌面 `FileTree.vue` 改用 Tauri dialog 选工程目录(#31)。
- Java 端:**RAG 已真实接通**(G5:`OpenAICompatibleEmbeddingProvider` + 三入口 `setRagService`)、**任务持久化已落地**(G7:`config` 表 + `task_*` 落库 + `PlanRecorder`)、**PostProcessor 已加**(G6)、**真实 embedding e2e 测试已加**(G8)。**会话记忆三件套已实现**(#29:TopicDetector/ThreadManager/MemoryRetriever,已接入 AgentLoopImpl,提供话题线程记忆);**已出《桌面打包指南》文档**(#30,环境要求 JDK21+JavaFX+WiX),实际 jpackage 打包仍待用户装齐环境。新增 `run.bat` Windows CLI 启动脚本。已知有意取舍:① `messages.tool_calls` 暂不持久化(留待后续)。
- 文档归档:`agent-ux-enhancements/design_归档.md`、`zvec-rag-integration/tasklist_归档.md`;zvec/data-storage 两设计文档仅补双栈差异说明、未归档。

## 用户对「会话/工作目录架构」的期望(2026-07-27,**已实现**)
- 需求冻结 v2.1(文档 `ai-coding-tool-ts/docs/会话工作目录与Agent架构目标需求梳理 2026-07-27 13-48-09.md`)。按 §6 顺序 A+B 全部落地:数据模型(workspaceDir/agentId/agentType)、WORKSPACE_ROOT(项目相关,默认 `<项目根>/workspace/`)、两层目录(项目根=agent 绑定层 + 任务隔离子目录=会话层)、前端两层展示、AgentRegistry(按 projectPath 索引收口 new AgentLoop)、目录画像 `<projectPath>/.agent/profile.json` 约定 + 总 agent(复用 MainAgent)同步契约预留。core build + web/server `tsc --noEmit` 均通过。详见 `2026-07-27.md`。
- 用户心智模型:① 默认空间应是 agent **安装目录下 `workspace/`**,且**每次创建任务按时间建子目录**(每任务一目录);② 一个**会话应绑定一个目录 + 一个工作 agent**(常驻);③ 应有一个**总 agent / 总管理机制**统筹所有会话。
- 当前实现**未如此**:workspace 是 project 级共享 rootPath(默认 `~/ai-coding-tool-workspace` 或回退主目录),会话不绑独立目录、无按时间子目录;agent 是会话启动时临时 new 的 `AgentLoop`,非常驻;SessionManager 仅 SQLite 记录层,非调度 agent。
- 状态:**需求已冻结(v2.1,2026-07-27 14:16 起草,14:36 确认粒度)**:agent 粒度=**目录级**(每目录一个 agent,跨该目录所有任务复用、持续学习);同目录新任务复用上次 agent,仅当该目录 agent 丢失(如任务被删)才新建。文档 v2.1 即为目录级,有效,待开发。文档 `ai-coding-tool-ts/docs/会话工作目录与Agent架构目标需求梳理 2026-07-27 13-48-09.md`。核心决策:① A 必做(项目目录绑 agent+按时间任务子目录隔离);② B 预留(总 agent=画像聚合器,非调度器);③ WORKSPACE_ROOT=项目相关(默认 `<项目根>/workspace/`,打包后可配置);④ 两层目录:项目工作根(=projectPath,agent 绑定层)+ 任务隔离子目录(会话层)。**agent 粒度=目录级(2026-07-27 14:36 确认)**:一个目录=一个 agent,跨该目录所有任务复用、持续学习;同目录新任务复用上次 agent,仅当该目录 agent 丢失(如任务被删、找不到对应 agent)才新建。总 agent 汇总各目录 agent 画像。⑤ AgentRegistry 按 projectPath 索引收口 new AgentLoop(有则复用、无则新建);⑥ 目录画像存 `<projectPath>/.agent/profile.json`;⑦ 总 agent 复用 MainAgent,任务结束增量同步。开发顺序见文档 §6。
- 关联修正(已修,2026-07-25):vite proxy 3002→3009(孤儿 vite 占 3002 导致 /api 全被回 HTML、defaultWorkspace 永远空);WorkspacePicker「使用默认目录」改为 `defaultWorkspace || rootPath` 优先真实路径;packages/server HITL 迁移到 resolveInterrupt。
- **进程现状(2026-07-27 核查)**:1421/3002/3009 三个端口当前均无监听,本项目 dev 进程已停,用户后续自行启动。

## Java 代码规范约定(2026-09-10 确立,code-style-java 技能)
- **类注释 @author 作者名 = `jizhen`**(取自 git config user.name,用户已确认;首次使用已写入记忆,后续整理直接复用,不再询问)。
- **Java 版本 = 21**(根 pom `java.version=21`),`Map.of`/`List.of`/`stream.toList()` 等现代语法均可用,无低版本约束。
- **行尾 = CRLF**(根 pom spotless `lineEndings=WINDOWS`),整理后须保证文件内行尾统一为 CRLF。
- **范围边界**:只改风格不改行为;纯注释改动无需编译,代码维度改动(命名/this./提取)需告知用户自行编译;不主动 commit(提交走 commit-review)。

## 前端版本入口布局(2026-09-10 确立)
- **V3 是默认版本**:`packages/web/index.html`(Vite 默认页)→ `src/main-v3.ts` → `AppV3.vue`(终态三栏),无需改。
- **历史版本已归集到 `packages/web/src/versions/`**:`v1/`(App.vue+main.ts+index-v1.html)、`v2/`(AppV2.vue+main-v2.ts+index-v2.html)。根目录只留 V3 的 `AppV3.vue`/`main-v3.ts` 与 `index.html`/`index-v3.html`。
- 迁移文件的相对 import 已转 `@/` 别名(tsconfig 与 vite 均配 `@/*→src`);`vite.config.mjs` 的 rollup input 含 `main/mainV1/mainV2/mainV3` 四入口。访问历史版:dev 下开 `/src/versions/v1/index-v1.html` 或 `/src/versions/v2/index-v2.html`。
- 说明:V1(`App.vue`)本质是嵌了 `AppV2` 的旧壳,main.ts 未设 `data-ui-version`(沿用 main-v2.css 变量);仅作历史存档,功能以 V3 为准。
