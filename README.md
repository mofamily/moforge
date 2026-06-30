# AI Coding Tool (AI 编程助手)

一个类 Claude Code 的 AI 编程助手工具，支持 CLI 终端交互，最终目标封装为 Windows .exe 桌面应用。

## 项目概述

本项目旨在开发一个运行在本地的 AI 编程助手，通过对接大语言模型（LLM），将自然语言指令转化为实际的代码操作（读写文件、执行命令、搜索代码等）。

### 核心理念

```
你（用户）→ 自然语言描述需求 → AI 编程工具 → LLM 推理 → 工具执行 → 结果反馈
```

不是简单的聊天机器人，而是能真正动手修改代码、执行任务的 AI Agent。

## 支持的模型

### 云端模型（需要 API Key）

| 标识 | 模型 | 提供商 | 说明 |
|------|------|--------|------|
| `qwen` | qwen-plus | 阿里云通义千问 | 中文能力强，性价比高 |
| `deepseek` | deepseek-chat | DeepSeek | 编程能力强，价格便宜 |
| `zhipu` | glm-4-flash | 智谱 AI | 多模态支持好 |
| `moonshot` | moonshot-v1-8k | Moonshot (Kimi) | 超长上下文 |
| `openai` | gpt-4o-mini | OpenAI | 综合能力最强 |

### 本地模型（免费，通过 Ollama 运行）

| 模型 | 大小 | 推荐场景 | 拉取命令 |
|------|------|----------|----------|
| qwen2.5:7b | ~4.4GB | 中文编程（推荐） | `ollama pull qwen2.5:7b` |
| llama3:8b | ~4.7GB | 通用编程 | `ollama pull llama3:8b` |
| codellama:7b | ~3.8GB | 代码生成专用 | `ollama pull codellama:7b` |
| deepseek-coder-v2:16b | ~8.9GB | 高质量代码（需好显卡） | `ollama pull deepseek-coder-v2:16b` |

> Ollama 模型列表：https://ollama.com/search

## 技术栈

项目采用双技术栈并行开发策略：

| 实现 | 语言 | CLI框架 | 桌面框架 | 目录 |
|------|------|---------|----------|------|
| 方案 A | TypeScript + Vue 3 | Ink (React TUI) | Tauri 2.x | `ai-coding-tool-ts/` |
| 方案 B | Java 17 | JLine3 + Picocli | JavaFX | `ai-coding-tool-java/` |

## 目录结构

```
/
├── README.md                     # 项目说明（本文件）
├── 设计文档/                      # 需求与技术设计文档
│   ├── design-conventions.md     # 设计文档编写规范
│   └── ai-coding-tool/           # 本期功能设计
│       ├── requirements.md       # 需求文档（EARS 规范）
│       └── design.md             # 技术设计文档
├── 学习文档/                      # 技术学习资料
│   └── learning-guide.md         # AI 编程工具原理科普
├── 开发汇总/                      # 开发进度追踪（协作共享）
│   ├── 功能汇总.md                # 全部功能矩阵
│   ├── 启动手册.md                # 完整启动指南
│   ├── 开发进度_20260624.md       # 日进度归档
│   ├── 开发进度_20260625.md
│   ├── 开发进度_20260626.md
│   ├── 开发进度_20260627.md
│   ├── 开发进度_20260627_今日实时.md
│   ├── 开发进度_20260629.md       # 全面审查报告
│   ├── 开发进度_20260629_今日实时.md # 工具扩展实时
│   └── 开发进度_20260630.md       # 今日代码审查与状态梳理
├── skill/                        # 技能定义
│   └── commit-review/            # 代码审查技能
├── .monkeycode/                  # AI 平台元数据
│   ├── MEMORY.md                 # 用户指令记忆
│   └── specs/                    # 历史需求规格
├── ai-coding-tool-ts/            # TypeScript 实现
│   ├── packages/
│   │   ├── core/                 # Agent 核心引擎
│   │   │   ├── src/
│   │   │   │   ├── agent/        # ReAct 循环 (AgentLoop)
│   │   │   │   ├── tools/        # 33 个工具 (file/bash/search/git/web/project/task/utility/rag)
│   │   │   │   ├── context/      # 上下文管理 (TopicDetect/MemoryRetrieve/Thread/Compose/PostProcess)
│   │   │   │   ├── planning/     # 任务规划 (IntentAnalyze/TaskPlan/AutoConfirm/Evaluate)
│   │   │   │   ├── llm/          # LLM Provider (8 家 + Ollama)
│   │   │   │   ├── rag/          # RAG 语义搜索 (zvec 向量库 + Embedding)
│   │   │   │   ├── mcp/          # MCP 协议客户端
│   │   │   │   ├── session/      # SQLite 会话持久化
│   │   │   │   ├── security/     # AES-256-GCM 加密 + 操作日志
│   │   │   │   └── config/       # 配置管理
│   │   ├── cli/                  # CLI 终端界面 (readline + chalk)
│   │   ├── desktop/              # Vue 3 + Tauri 桌面应用
│   │   │   ├── src/components/   # Vue 组件 (ChatPanel/CodeBlock/FileTree/SessionList 等 10 组件)
│   │   │   ├── src/stores/       # Pinia 状态管理
│   │   │   ├── src/composables/  # 组合式 API (useAgent/useSession)
│   │   │   └── src-tauri/        # Tauri 2.x 配置
│   │   └── web/                  # 浏览器版 (B/S)
│   │       ├── server/           # Express + WebSocket 服务端
│   │       └── src/              # Vue 3 前端 (10 组件, 复用 desktop)
│   └── start.sh                  # 启动脚本
└── ai-coding-tool-java/          # Java 实现
    ├── ai-tool-core/             # Agent 核心引擎 (AgentLoop/Tools/LLM/Security/Session/MCP)
    ├── ai-tool-cli/              # CLI 终端界面 (JLine3 + Picocli)
    ├── ai-tool-desktop/          # JavaFX 桌面应用 (AgentService→AgentLoopImpl 已接通)
    │   └── src/main/java/com/aitool/desktop/
    │       ├── AIToolDesktopApp.java
    │       ├── MainWindow.java
    │       ├── component/        # UI 组件 (ChatPanel/CodeBlock/SidebarPanel 等)
    │       └── service/          # AgentService 桥接层
    ├── ai-tool-web/              # Spring Boot 浏览器版 (后端空壳, Agent 待接通)
    └── start.sh                  # 启动脚本
```

## 快速开始

### 前置要求

- **TypeScript 版本**：Node.js >= 20、npm >= 10
- **Java 版本**：JDK 17+、Maven 3.8+

### 获取 LLM API Key（两种方式任选）

#### 方式一：使用云端 API（需要 API Key）

任选一个国内服务商注册并获取 API Key：

| 服务商 | 注册地址 | 环境变量 |
|--------|----------|----------|
| 通义千问 (Qwen) | https://dashscope.aliyun.com/ | `QWEN_API_KEY` |
| DeepSeek | https://platform.deepseek.com/ | `DEEPSEEK_API_KEY` |
| 智谱 GLM | https://open.bigmodel.cn/ | `ZHIPU_API_KEY` |

#### 方式二：使用本地 Ollama 模型（免费，无需 API Key）

[Ollama](https://ollama.com) 是一个在本地运行大语言模型的工具，无需联网，无需 API Key，数据完全保存在本地。

```bash
# 1. 安装 Ollama
# 访问 https://ollama.com 下载并安装

# 2. 拉取模型（Docker 类比：ollama pull = docker pull）
ollama pull qwen2.5:7b        # 通义千问 2.5 7B（推荐，中文能力强）
ollama pull llama3:8b          # Meta Llama 3 8B
ollama pull codellama:7b       # 代码生成专用模型

# 3. 确认模型已就绪
ollama list

# 4. 启动时使用 Ollama
./start.sh -p ollama -m qwen2.5:7b
```

### 启动 TypeScript 版本

```bash
# 安装依赖
cd ai-coding-tool-ts
npm install

# 方式一：使用云端 API Key
export DEEPSEEK_API_KEY=sk-xxxxxxxxxxxxx
./start.sh -p deepseek

# 方式二：使用本地 Ollama（无需 API Key，需先运行 ollama serve）
./start.sh -p ollama -m qwen2.5:7b

# 或直接使用 npm
npx tsx packages/cli/src/index.ts chat -p deepseek -k sk-xxxxxxxxxxxxx
npx tsx packages/cli/src/index.ts chat -p ollama -m qwen2.5:7b -k ollama
```

### 启动桌面应用 (Web 预览)

```bash
cd ai-coding-tool-ts

# 构建核心模块
npm run build:core

# 启动桌面 Web 预览
npm run dev:desktop
# 浏览器打开 http://localhost:1420

# 构建生产版本
npm run build:desktop
```

> Windows 原生 .exe 需安装 Rust 后执行 `cargo tauri dev`

### 启动 Java 版本

```bash
# 编译项目
cd ai-coding-tool-java
mvn compile

# 方式一：使用云端 API Key
export DEEPSEEK_API_KEY=sk-xxxxxxxxxxxxx
./start.sh -p deepseek

# 方式二：使用本地 Ollama
./start.sh -p ollama -m qwen2.5:7b

# 或直接使用 Maven
mvn exec:java -pl ai-tool-cli -Dexec.mainClass=com.aitool.cli.AIToolCLI -Dexec.args="-p deepseek"
```

### 对话命令

| 命令 | 说明 |
|------|------|
| 输入文本然后回车 | 发送消息给 AI |
| `/exit` | 退出程序 |
| `/clear` | 清空对话历史 |
| `/model <name>` | 切换使用的模型（如 `/model ollama-qwen`） |
| `/models` | 列出所有已配置的可用模型 |

### 模型切换

工具支持在配置文件中预定义多个模型（云端或本地），运行时通过命令切换：

```json
// ~/.ai-coding-tool/config.json
{
  "activeProvider": "ollama-qwen",
  "providers": {
    "deepseek": {
      "baseURL": "https://api.deepseek.com/v1",
      "apiKey": "sk-xxx",
      "model": "deepseek-chat"
    },
    "ollama-qwen": {
      "baseURL": "http://localhost:11434/v1",
      "apiKey": "ollama",
      "model": "qwen2.5:7b"
    }
  }
}
```

启动时指定模型：
```bash
./start.sh -p ollama -m qwen2.5:7b     # 使用本地 Ollama 千问
./start.sh -p deepseek                   # 使用云端 DeepSeek
```

## 开发阶段

| 阶段 | 状态 | 内容 |
|------|:----:|------|
| Phase 1 | 已完成 | LLM 对接 + 流式对话 REPL (8 家 Provider + Ollama) |
| Phase 2 | 已完成 | 工具系统 (33 个工具 TS / 27 个工具 Java) + Agent 循环 (ReAct) + 模型管理 + 安全沙箱 + 会话持久化 |
| Phase 3 | 已完成 | CLI 产品化 (TUI/Markdown/历史/补全/会话/MCP/规则) + RAG 启动集成 (--rag) |
| Phase 4 | 进行中 | 桌面应用封装 — TS (Vue 3 + Tauri) 基础完成, Agent 桥接待接; Java (JavaFX) 基础完成 |
| Phase 5 | 进行中 | 浏览器版 — TS (Express+WebSocket+Vue3) 完整可用; Java (SpringBoot) 后端空壳 |
| Phase 6 | 进行中 | 上下文管理 + 任务规划 — TS 端全套完成 (TopicDetect/ContextCompose/IntentAnalyze/TaskPlan/Evaluate) |

## 文档

- **需求文档**：[设计文档/ai-coding-tool/requirements.md](设计文档/ai-coding-tool/requirements.md)
- **技术设计**：[设计文档/ai-coding-tool/design.md](设计文档/ai-coding-tool/design.md)
- **设计规范**：[设计文档/design-conventions.md](设计文档/design-conventions.md)
- **学习指南**：[学习文档/learning-guide.md](学习文档/learning-guide.md)
- **功能汇总**：[开发汇总/功能汇总.md](开发汇总/功能汇总.md)
- **启动手册**：[开发汇总/启动手册.md](开发汇总/启动手册.md)
- **最新进度**：[开发汇总/开发进度_20260630.md](开发汇总/开发进度_20260630.md)

## 参考项目

- [opencode](https://github.com/anomalyco/opencode) - 开源 AI 编程助手（TypeScript + Ink）
- [Claude Code](https://docs.anthropic.com/en/docs/claude-code) - Anthropic 官方 AI 编程工具
- [aider](https://github.com/paul-gauthier/aider) - Python AI 编程助手
