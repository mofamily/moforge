# 墨坊 MoForge（AI 编程助手）

一个类 Claude Code 的本地 AI 编程助手：用自然语言描述需求，由 LLM 推理，再由工具真正动手（读写文件、执行命令、检索代码、调用 MCP 等），结果回灌给用户。最终目标是封装为 Windows 桌面应用，数据全部留在本机。

## 项目概述

```
你（用户）→ 自然语言描述需求 → 墨坊 Agent → LLM 推理 → 工具执行 → 结果反馈
```

不是聊天机器人，而是能真正修改代码、执行任务的 AI Agent。

## 三条技术栈

| 栈 | 目录 | 说明 |
|------|------|------|
| TypeScript（主线） | `moforge-ts/` | pnpm monorepo；Web 版与 Electron 桌面版共用同一个后端 |
| Java | `moforge-java/` | Maven 多模块（Java 21），与 TS 架构对照，另含 Spring AI 试验模块 |
| Python | `moforge-deepagent/` | FastAPI + LangChain deepagents，协议兼容的替代后端，前端零改动接入 |

## 目录结构

```
/
├── README.md
├── docs/                              # 唯一文档来源（VitePress）
│   ├── 项目总览.md / index.md
│   ├── design/                        # 设计文档
│   ├── dev/                           # 开发日志、问题登记、待办、报告
│   ├── learn/  ts/  java/  python/  spring-ai/
│   └── 历史归档/
├── .workbuddy/memory/                 # 跨会话项目记忆（MEMORY.md + 每日日志）
├── .monkeycode/MEMORY.md              # 早期用户指令记忆
├── .pitfall_manual.md                 # Electron 桌面端踩坑复盘手册
├── moforge-ts/                        # TypeScript 实现
│   ├── packages/
│   │   ├── core/                      # Agent 核心引擎
│   │   ├── cli/                       # CLI 终端界面
│   │   ├── web/                       # 浏览器版：Vue 3 前端 + Express/WebSocket 后端（server/）
│   │   ├── desktop-electron/          # Electron 桌面应用（当前桌面壳，复用 web V3）
│   │   ├── desktop/                   # Tauri 桌面应用（早期版本，保留）
│   │   └── server/                    # 早期平行后端（与 web/server 功能重叠，待合并）
│   ├── sim-verify/                    # 场景验证脚本
│   ├── start*.bat / start*.sh         # 启动脚本
│   └── CONVENTIONS.md                 # 编码规范
├── moforge-java/                      # Java 实现
│   ├── moforge-core/                  # Agent 核心引擎（AgentLoop / 工具 / LLM / 安全 / 会话 / MCP / RAG）
│   ├── moforge-cli/                   # CLI（JLine3 + Picocli）
│   ├── moforge-desktop/               # JavaFX 桌面应用
│   ├── moforge-web/                   # Spring Boot 浏览器版后端
│   └── moforge-springai/              # Spring AI Alibaba 试验后端
└── moforge-deepagent/                 # Python 实现
    ├── app/                           # FastAPI 入口、路由、Agent 引擎、会话、工具
    ├── tests/                         # 离线测试
    └── AGENTS.md                      # deepagents 长期记忆
```

## TypeScript 主线

### 包一览

| 包 | 说明 | 关键入口 |
|------|------|------|
| `@moforge/core` | Agent 引擎：ReAct 循环、子代理、工具、上下文、任务规划、LLM Provider、MCP、RAG（zvec）、安全、会话（SQLite）、技能 | `src/agent/agent-loop.ts` |
| `@moforge/cli` | 终端界面（commander + chalk） | `src/index.ts` |
| `@moforge/web` | V3 前端（Vue 3 + Element Plus + Pinia + Monaco）与后端（Express + WebSocket） | `src/AppV3.vue`、`server/src/index.ts` |
| `@moforge/desktop-electron` | Electron 33 桌面壳，复用 web V3；含主题、桌宠、自动更新 | `electron/main.ts` |
| `@moforge/desktop` | Tauri 2.x 桌面应用（早期版本，保留） | `src/App.vue`、`src-tauri/` |
| `@moforge/server` | 早期平行后端，与 `web/server` 功能重叠 | `src/index.ts` |

### 能力概览

- **Agent**：ReAct 循环、子代理、任务规划（意图分析 → 计划 → 确认门 → 逐步执行）、上下文管理、HITL 人工确认、权限预设与工具级审批
- **工具**：内置约 38 个（文件、命令、搜索、Git、浏览器、图像、RAG、任务、记忆等），以设置页「能力」页列出的为准
- **模型**：OpenAI 兼容与 Anthropic 两种 Provider 实现；内置 DeepSeek、通义千问、智谱、Ollama 预设，可在设置页新增自定义渠道
- **知识**：RAG 语义检索（zvec）、会话记忆、MCP 客户端、Skills
- **界面**：Web V3、Electron 桌面、CLI

### 环境要求

- Node.js **22.20.0**（`.nvmrc`；根 `package.json` 要求 `>=22.20.0 <23`）
- pnpm（workspace + `workspace:*`）
- Java 版：JDK 21、Maven 3.8+
- Python 版：Python 3.10+（仓内自带 `.venv`）

> Node 版本必须与 `.nvmrc` 一致。`better-sqlite3` 等原生模块按 Node 22 编译，版本不符时启动会报 `NODE_MODULE_VERSION` 不匹配（需切回 Node 22.20.0，或由你重新编译原生模块）。

### 安装

```bash
cd moforge-ts
pnpm install
```

> `@mofamily/kernel`（墨家族统一内核）默认按版本号从 npm registry 安装；需要联调本地内核时见「使用本地内核」。

### 使用本地内核（可选）

默认从 registry 安装 `@mofamily/kernel`。联调本地内核时不用改 `package.json`，设一个环境变量再安装即可：

```powershell
# 本次会话指向本地内核（该目录需已执行 npm run build）
$env:MOFAMILY_KERNEL_PATH = "G:\15_mofamily\mokernel"
pnpm install

# 还原为远程源
Remove-Item Env:MOFAMILY_KERNEL_PATH
pnpm install
```

本地模式会把 `link:` 写进 `pnpm-lock.yaml`，提交前请还原为远程源。

### 启动

| 场景 | 命令 | 端口 |
|------|------|------|
| 浏览器版（前端 + 后端） | `pnpm run dev:web` | Vite 1421 → 后端 3001 |
| CLI | `pnpm --filter @moforge/cli exec tsx src/index.ts chat` | — |
| Electron 桌面版 | `pnpm run dev:desktop-electron` | 后端 3101、Vite 1422 |
| Tauri 桌面版（早期） | `pnpm run dev:desktop` | 1420 |
| 文档站 | `pnpm run dev:docs` | 5173 |

`dev:web` 的 `predev` 钩子会先重建 `@moforge/core` 的 `dist`；改动 core 后必须重新构建，否则运行期会缺符号。

Windows 也可用启动脚本：`start-cli.bat`、`start-web.bat`、`start-desktop.bat`（后者启动的是 Tauri 版的 Web 预览，不是 Electron）；Linux / macOS 用 `start.sh`。

### 构建与测试

```bash
pnpm run build:core     # 只重建 core
pnpm run build:web      # core + web 前端 + web 后端
pnpm run dist:desktop   # Electron 打包（electron-builder）
pnpm test               # core 单测（vitest）
pnpm --filter @moforge/web run test:family
pnpm --filter @moforge/desktop-electron run test:theme
```

### CLI

```bash
pnpm --filter @moforge/cli exec tsx src/index.ts chat -p deepseek
pnpm --filter @moforge/cli exec tsx src/index.ts chat -p ollama -m qwen2.5:7b -k ollama
```

| 参数 | 说明 |
|------|------|
| `-p, --provider <provider>` | 服务商：`qwen` / `deepseek` / `zhipu` / `moonshot` / `openai` / `ollama` / `anthropic` |
| `-m, --model <model>` | 模型名称，不传则用服务商默认模型 |
| `-k, --key <key>` | API Key（会暴露到进程列表与 Shell 历史，建议改用环境变量或交互输入） |
| `-b, --base-url <url>` | 自定义 API 端点 |
| `--rag` | 启用 RAG 语义代码搜索与会话记忆 |

| 命令 | 说明 |
|------|------|
| `/help` | 显示帮助 |
| `/exit` | 退出并保存会话 |
| `/clear` | 清空当前会话历史 |
| `/models` | 列出所有可用模型 |
| `/model <id> [model] [key]` | 切换模型，可选传入 API Key（会写入 `config.json`） |
| `/session`、`/session new`、`/session <id>` | 列出 / 新建 / 切换会话 |
| `/skills`、`/skill <name>` | 列出 / 挂载技能 |
| `/attach <path>` | 附带文件内容到下一轮 |
| `/rules` | 显示当前项目 `.moforgerc` 规则 |
| `/mcp` | 列出 MCP 服务器连接状态 |

### 模型与 API Key

| 标识 | 默认模型 | 端点 | 说明 |
|------|------|------|------|
| `deepseek` | deepseek-chat | `https://api.deepseek.com/v1` | 编程能力强，价格便宜 |
| `qwen` | qwen-plus | `https://dashscope.aliyuncs.com/compatible-mode/v1` | 中文能力强，性价比高 |
| `zhipu` | glm-4-flash | `https://open.bigmodel.cn/api/paas/v4` | 国产大模型，免费额度 |
| `ollama-qwen` | qwen2.5:7b | `http://localhost:11434/v1` | 本地运行，免费 |
| 自定义 | — | OpenAI 兼容端点 | 设置页「模型厂商」新增 |

API Key 的配置方式：

- **设置页**：模型厂商页填写，持久化到 `config.json`
- **环境变量**：CLI 读取 `QWEN_API_KEY` / `DASHSCOPE_API_KEY` / `DEEPSEEK_API_KEY` / `ZHIPU_API_KEY` / `MOONSHOT_API_KEY` / `OPENAI_API_KEY` / `ANTHROPIC_API_KEY`，通用兜底 `MOFORGE_API_KEY`（兼容 `AI_TOOL_API_KEY`）

本地 Ollama（无需 API Key，数据不出本机）：

```bash
ollama pull qwen2.5:7b        # 通义千问 2.5 7B（推荐，中文能力强）
ollama pull llama3:8b         # 通用编程
ollama pull codellama:7b      # 代码生成专用
ollama pull deepseek-coder-v2:16b   # 高质量代码（需较好的显卡）
```

> Ollama 模型列表：https://ollama.com/search

### 配置

| 项 | 位置 |
|------|------|
| 数据目录 | `~/.moforge`（旧名回退 `~/.mofang` → `~/.ai-coding-tool`），可用 `MOFORGE_DATA_DIR` 覆盖 |
| 配置文件 | `<数据目录>/config.json`；写前自动备份为 `config.json.bak` |
| 会话库 | `<数据目录>/sessions.db`（SQLite） |
| 项目规则 | `.moforgerc`（兼容 `.mofangrc` / `.aitoolrc` / `.cursorrules`） |
| 环境变量 | `MOFORGE_*`（兼容 `MOFANG_*` / `AI_TOOL_*`）；后端 `PORT`（默认 3001）、`HOST`（默认 127.0.0.1）、`AUTH_TOKEN` |

- apiKey 随配置明文落盘（文件权限 0600；Windows 上 `chmod` 只映射只读位）。
- 后端默认只监听 `127.0.0.1`；跨机访问需 `HOST=0.0.0.0`，并务必配置 `AUTH_TOKEN`。
- 前端 dev server 以 `--host 0.0.0.0` 启动（局域网可达），但经它代理的 `/api`、`/ws` 仍指向本机后端。
- **三条技术栈共用同一个数据目录与 `config.json`**（均支持 `MOFORGE_DATA_DIR`）。各栈写入格式不同，混用会互相覆盖，详见「已知限制」。

## Java 版

```bash
cd moforge-java
mvn compile
./start.sh -p deepseek        # Windows: start.bat / run.bat
start-desktop.bat             # JavaFX 桌面版
```

| 模块 | 说明 |
|------|------|
| `moforge-core` | Agent 引擎：AgentLoop、工具、LLM、上下文、规划、会话、安全、MCP、RAG |
| `moforge-cli` | CLI（JLine3 + Picocli），入口 `com.moforge.cli.MoForgeCLI` |
| `moforge-desktop` | JavaFX 桌面应用 |
| `moforge-web` | Spring Boot 浏览器版后端 |
| `moforge-springai` | Spring AI Alibaba 试验后端，详见其 `README.md` |

## Python 版

```bash
cd moforge-deepagent
python -m venv .venv && .venv\Scripts\activate
pip install -r requirements.txt
uvicorn app.main:app --host 127.0.0.1 --port 3001
```

与 TS 后端同为 3001 端口：需先停掉 TS 后端，或修改 `packages/web/vite.config.mjs` 的代理目标。离线测试（不发起网络请求）：`python tests/test_endpoints.py`、`test_memory.py`、`test_planning.py` 等，详见 `moforge-deepagent/README.md`。

## 文档

| 内容 | 位置 |
|------|------|
| 项目总览 / 文档地图 | `docs/项目总览.md`、`docs/index.md` |
| 设计文档 | `docs/design/` |
| 开发日志、问题登记、待办 | `docs/dev/` |
| TS 编码规范 | `moforge-ts/CONVENTIONS.md` |
| 项目记忆（跨会话） | `.workbuddy/memory/MEMORY.md` |
| 桌面端踩坑手册 | `.pitfall_manual.md` |
| Python 后端 | `moforge-deepagent/README.md` |
| Spring AI 模块 | `moforge-java/moforge-springai/README.md` |

## 开发约定（红线）

- AI 不自动执行 git、install、build；依赖安装与 core 重建由用户执行。
- 不把密钥、令牌写入代码、日志或提交。
- 意图与规划的判定权归 LLM，不用关键词启发式否决。
- 磁盘持久数据（数据目录、规则文件、localStorage 键、加密盐）改名一律「新名 + 旧名回退」，不直接替换。
- 文档统一写 `docs/`；问题按 `docs/dev/V3问题排查与修复登记*.md` 登记。

## 当前状态

| 模块 | 状态 |
|------|------|
| TS `core` / `web` | 主力在用，持续演进 |
| TS `desktop-electron` | 当前桌面壳，开发中 |
| TS `cli` | 可用 |
| TS `desktop`（Tauri）/ `server` | 早期版本，保留 |
| Java `core` / `cli` / `desktop` / `web` | 架构对照实现 |
| Java `springai` | 试验模块 |
| Python `deepagent` | 可选替代后端 |

> 本表按仓库现状整理，未逐项运行验证。

## 已知限制

1. **`@mofamily/kernel` 依赖已发布的 npm 包**：内核已发布到 npmjs（`@mofamily/kernel@0.1.0`，MIT，公开）；联调本地内核时按「使用本地内核」设置 `MOFAMILY_KERNEL_PATH`。
2. **`config.json` 多栈共用、格式不统一**：TS Web/桌面（数组 + 明文）、TS core/CLI（按磁盘既有形态回写）、Java（Record + 加密）、Python（按自身模型整文件序列化）写同一个文件。同一台机器上混用多个栈，或在 Web 运行时用 CLI `/model` 切换模型，都可能互相覆盖。稳妥做法：同一时间只让一个栈写配置，或用 `MOFORGE_DATA_DIR` 给各栈独立的数据目录。
3. **部分核心文件体量较大**：`agent-loop.ts`、`agent-service.ts`、`useAgent.ts`、`session-manager.ts` 远超 `CONVENTIONS.md` 建议的单文件 600 行。

## 许可与声明

- 许可：[MIT](./LICENSE)
- 免责声明：[DISCLAIMER.md](./DISCLAIMER.md)
- AI 声明：[AI.md](./AI.md)

名称与标识：墨坊 / MoForge、墨家族 / MoFamily、墨滴仔等名称与标识不随代码授权；二次开发或商业发行请使用不同名称，并保留本项目的版权声明。

## 参考项目

- [opencode](https://github.com/anomalyco/opencode) - 开源 AI 编程助手（TypeScript + Ink）
- [Claude Code](https://docs.anthropic.com/en/docs/claude-code) - Anthropic 官方 AI 编程工具
- [aider](https://github.com/paul-gauthier/aider) - Python AI 编程助手
- [deepagents](https://docs.langchain.com/oss/python/deepagents/overview) - Python 栈底座
- [Spring AI Alibaba](https://github.com/alibaba/spring-ai-alibaba) - Java 试验模块底座
