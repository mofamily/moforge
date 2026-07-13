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
