# AI Coding Tool (AI 编程助手)

一个类 Claude Code 的 AI 编程助手工具，支持 CLI 终端交互，最终目标封装为 Windows .exe 桌面应用。

## 项目概述

本项目旨在开发一个运行在本地的 AI 编程助手，通过对接大语言模型（LLM），将自然语言指令转化为实际的代码操作（读写文件、执行命令、搜索代码等）。

### 核心理念

```
你（用户）→ 自然语言描述需求 → AI 编程工具 → LLM 推理 → 工具执行 → 结果反馈
```

不是简单的聊天机器人，而是能真正动手修改代码、执行任务的 AI Agent。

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
├── ai-coding-tool-ts/            # TypeScript 实现
│   ├── packages/
│   │   ├── core/                 # Agent 核心引擎
│   │   ├── cli/                  # CLI 终端界面
│   │   └── desktop/              # Vue + Tauri 桌面应用（规划中）
│   └── start.sh                  # 启动脚本
└── ai-coding-tool-java/          # Java 实现
    ├── ai-tool-core/             # Agent 核心引擎
    ├── ai-tool-cli/              # CLI 终端界面
    ├── ai-tool-desktop/          # JavaFX 桌面应用（规划中）
    └── start.sh                  # 启动脚本
```

## 快速开始

### 前置要求

- **TypeScript 版本**：Node.js >= 20、npm >= 10
- **Java 版本**：JDK 17+、Maven 3.8+

### 获取 LLM API Key

任选一个国内服务商注册并获取 API Key：

| 服务商 | 注册地址 | 环境变量 |
|--------|----------|----------|
| 通义千问 (Qwen) | https://dashscope.aliyun.com/ | `QWEN_API_KEY` |
| DeepSeek | https://platform.deepseek.com/ | `DEEPSEEK_API_KEY` |
| 智谱 GLM | https://open.bigmodel.cn/ | `ZHIPU_API_KEY` |

### 启动 TypeScript 版本

```bash
# 安装依赖
cd ai-coding-tool-ts
npm install

# 设置 API Key（以 DeepSeek 为例）
export DEEPSEEK_API_KEY=sk-xxxxxxxxxxxxx

# 启动对话
./start.sh -p deepseek

# 或直接使用 npm
npx tsx packages/cli/src/index.ts chat -p deepseek -k sk-xxxxxxxxxxxxx
```

### 启动 Java 版本

```bash
# 编译项目
cd ai-coding-tool-java
mvn compile

# 设置 API Key
export DEEPSEEK_API_KEY=sk-xxxxxxxxxxxxx

# 启动对话
./start.sh -p deepseek

# 或直接使用 Maven
mvn exec:java -pl ai-tool-cli -Dexec.mainClass=com.aitool.cli.AIToolCLI -Dexec.args="-p deepseek"
```

### 对话命令

| 命令 | 说明 |
|------|------|
| 输入文本然后回车 | 发送消息给 AI |
| `/exit` | 退出程序 |
| `/clear` | 清空对话历史 |

## 开发阶段

| 阶段 | 状态 | 内容 |
|------|------|------|
| Phase 1 | 已完成 | LLM 对接 + 流式对话 REPL |
| Phase 2 | 进行中 | 工具系统（读写文件、搜索、命令执行） |
| Phase 3 | 未开始 | CLI 产品化（TUI 界面、会话管理） |
| Phase 4 | 未开始 | 桌面应用封装（Windows .exe 安装包） |

## 文档

- **需求文档**：[设计文档/ai-coding-tool/requirements.md](设计文档/ai-coding-tool/requirements.md)
- **技术设计**：[设计文档/ai-coding-tool/design.md](设计文档/ai-coding-tool/design.md)
- **学习指南**：[学习文档/learning-guide.md](学习文档/learning-guide.md)
- **设计规范**：[设计文档/design-conventions.md](设计文档/design-conventions.md)

## 参考项目

- [opencode](https://github.com/anomalyco/opencode) - 开源 AI 编程助手（TypeScript + Ink）
- [Claude Code](https://docs.anthropic.com/en/docs/claude-code) - Anthropic 官方 AI 编程工具
- [aider](https://github.com/paul-gauthier/aider) - Python AI 编程助手
