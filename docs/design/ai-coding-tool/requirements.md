# AI 编程工具 - 需求文档

Feature Name: ai-coding-tool
Updated: 2026-06-23

## 引言

本项目目标是开发一款类似 Claude Code 的 AI 编程助手工具，最终打包为 Windows .exe 桌面应用。用户当前技术栈为 Java + Vue，本文档从该技术背景出发，梳理实现目标所需的全部专业知识和分步实施路径。

## 关键决策（2026-06-23 确认）

| 决策项 | 选择 | 说明 |
|--------|------|------|
| **技术栈** | **双实现并行**：TypeScript + Vue + Tauri 和 纯 Java 同时开发 | 用户要求两个技术栈都实践，各建独立目录 |
| **交付策略** | **先 CLI 再桌面** | Phase 1-3 做 CLI 终端工具，Phase 4 封装桌面应用 |
| **LLM 提供商** | **优先国内模型** | 通义千问、DeepSeek、智谱 GLM 等优先，兼顾 OpenAI 兼容协议 |

## 双技术栈目录规划

```
/workspace/
├── ai-coding-tool-ts/          # TypeScript 实现
│   ├── packages/
│   │   ├── core/                # Agent 核心 (共享)
│   │   ├── cli/                 # CLI 终端界面
│   │   └── desktop/             # Vue + Tauri 桌面应用
│   └── ...
├── ai-coding-tool-java/        # Java 实现
│   ├── ai-tool-core/            # Agent 核心 (共享)
│   ├── ai-tool-cli/             # CLI 终端界面
│   └── ai-tool-desktop/         # JavaFX/Swing 桌面应用
└── .monkeycode/specs/ai-coding-tool/
```

- **LLM (Large Language Model)**: 大语言模型，如 GPT-4、Claude、Qwen 等
- **Agent Loop**: AI Agent 的核心循环：思考 → 行动 → 观察 → 重复
- **Tool Calling / Function Calling**: LLM 调用外部工具（读写文件、执行命令等）的能力
- **REPL**: Read-Eval-Print Loop，交互式命令行界面
- **MCP (Model Context Protocol)**: 模型上下文协议，AI 工具与外部数据源的标准化连接协议
- **RAG (Retrieval-Augmented Generation)**: 检索增强生成，通过检索外部知识增强 LLM 输出
- **Tauri**: 使用 Rust 后端 + Web 前端的轻量级桌面应用框架
- **Electron**: 使用 Chromium + Node.js 的桌面应用框架

---

## 需求清单

### 需求 R1: LLM 对接与对话能力

**User Story:** AS 开发者，I want 工具能调用大语言模型进行对话，so that 我可以通过自然语言与 AI 交互完成编程任务。

#### 验收标准

1. 系统 SHALL 支持对接 OpenAI 兼容 API（包括 OpenAI、DeepSeek、通义千问等）
2. 系统 SHALL 支持对接 Anthropic API（Claude 系列模型）
3. 系统 SHALL 支持流式（Streaming）响应输出，用户可实时看到生成内容
4. 系统 SHALL 管理对话历史上下文，支持多轮对话
5. WHEN 用户发送消息, 系统 SHALL 自动管理 token 限制，超出时自动裁剪历史

#### 需要掌握的知识

| 知识领域 | 具体内容 | 难度 | 与你现有技能的关系 |
|----------|----------|------|---------------------|
| LLM API 协议 | OpenAI Chat Completions API、Anthropic Messages API | 低 | Java HTTP 客户端可直接调用 |
| SSE/流式处理 | Server-Sent Events、ReadableStream | 低 | 类似 Web 长连接，Vue 中 fetch/axios 有类似概念 |
| Token 计算 | tiktoken 编码器、token 计数与裁剪策略 | 低 | 算法逻辑，Java 可轻松实现 |
| Prompt 工程 | System Prompt 设计、Few-shot 示例 | 中 | 无直接关联，需新学 |

---

### 需求 R2: Agent 核心循环

**User Story:** AS 开发者，I want AI Agent 能自主调用工具完成任务，so that AI 不只是聊天，还能实际执行代码操作。

#### 验收标准

1. 系统 SHALL 实现 Agent 循环：LLM 输出解析 → 工具调用 → 结果反馈 → LLM 继续推理
2. 系统 SHALL 支持多轮工具调用，单次对话可连续调用多个工具
3. 系统 SHALL 实现工具调用超时控制与错误恢复
4. IF 工具调用失败, 系统 SHALL 将错误信息反馈给 LLM 以便重试
5. 系统 SHALL 限制最大工具调用轮数，防止无限循环

#### 需要掌握的知识

| 知识领域 | 具体内容 | 难度 | 与你现有技能的关系 |
|----------|----------|------|---------------------|
| Agent 架构模式 | ReAct 模式、思维链 (Chain of Thought) | 中 | Java 设计模式有相似概念 |
| Function Calling | OpenAI Function Calling 协议、Tool Use 规范 | 中 | 类似 Java RPC 调用概念 |
| 状态机设计 | Agent 状态管理、任务队列 | 中 | Java 状态模式、Spring 状态机 |
| 并发控制 | 异步执行、Promise/CompletableFuture | 低 | Java 多线程和 CompletableFuture |

---

### 需求 R3: 工具系统 (Tool System)

**User Story:** AS 开发者，I want Agent 能执行文件读写、代码搜索、命令执行等操作，so that AI 可以完成实际的编程任务。

#### 验收标准

1. 系统 SHALL 提供文件读取工具（支持分段读取大文件）
2. 系统 SHALL 提供文件写入/编辑工具（支持精确字符串替换）
3. 系统 SHALL 提供 Bash/Shell 命令执行工具（带安全沙箱）
4. 系统 SHALL 提供代码搜索工具（基于 ripgrep 的全文搜索）
5. 系统 SHALL 提供文件搜索工具（基于 glob 模式匹配）
6. 系统 SHALL 提供 Git 操作工具（status / diff / log / commit 等）
7. 系统 SHALL 提供 Web 搜索/抓取工具
8. 系统 SHALL 支持工具插件化注册，方便扩展

#### 需要掌握的知识

| 知识领域 | 具体内容 | 难度 | 与你现有技能的关系 |
|----------|----------|------|---------------------|
| 文件系统操作 | Node.js fs 模块 / Java NIO | 低 | Java IO 是基础技能 |
| 代码搜索 | ripgrep (rg)、grep、AST 搜索 | 中 | IDE 搜索功能概念相似 |
| 进程管理 | 子进程创建、stdin/stdout 管道、超时控制 | 中 | Java ProcessBuilder |
| AST 解析 | Tree-sitter、抽象语法树操作 | 高 | Java 有 JavaParser，概念可迁移 |
| Diff/Patch | unified diff 格式、精确代码编辑 | 中 | Git 使用经验有帮助 |
| 插件系统 | 动态加载、接口设计、SPI 机制 | 中 | Java SPI、Spring Plugin |

---

### 需求 R4: 项目上下文管理

**User Story:** AS 开发者，I want Agent 能理解我的项目结构和代码，so that AI 能给出符合项目上下文的建议。

#### 验收标准

1. 系统 SHALL 自动检测项目类型（package.json、pom.xml、build.gradle 等）
2. 系统 SHALL 读取并理解项目配置文件
3. 系统 SHALL 维护项目文件索引，支持快速搜索
4. 系统 SHALL 支持 .gitignore 规则，排除无关文件
5. 系统 SHALL 支持自定义上下文注入规则（类似 .cursorrules）

#### 需要掌握的知识

| 知识领域 | 具体内容 | 难度 | 与你现有技能的关系 |
|----------|----------|------|---------------------|
| 项目结构识别 | 各语言/框架的项目文件约定 | 低 | 日常开发经验丰富 |
| 文件索引 | 目录遍历、文件过滤、缓存策略 | 低 | 基础编程技能 |
| 上下文窗口管理 | Token 预算分配、优先级排序 | 中 | 需要理解 LLM 限制 |
| 规则系统 | YAML/TOML 解析、规则引擎 | 低 | Java 配置管理经验 |

---

### 需求 R5: CLI 终端界面

**User Story:** AS 开发者，I want 在终端中直接使用 AI 编程助手，so that 我可以在命令行环境中高效工作（第一阶段交付形态）。

#### 验收标准

1. 系统 SHALL 提供交互式 REPL 界面
2. 系统 SHALL 支持 Markdown 渲染（代码高亮、表格等）
3. 系统 SHALL 支持命令历史记录和搜索
4. 系统 SHALL 支持自动补全（命令、文件路径）
5. 系统 SHALL 支持快捷键操作（Ctrl+C 中断等）
6. 系统 SHALL 提供清晰的工具调用过程展示

#### 需要掌握的知识

| 知识领域 | 具体内容 | 难度 | 与你现有技能的关系 |
|----------|----------|------|---------------------|
| TUI 框架 | Ink (React/JSX 终端渲染)、Bubble Tea (Go)、Rich (Python) | 中 | 前端 UI 概念相似（声明式渲染） |
| ANSI 转义序列 | 颜色、光标控制、终端重绘 | 低 | 类似 CSS 样式概念 |
| 终端输入处理 | Raw mode、键盘事件、多行输入 | 中 | 类似 Vue 事件处理 |
| Markdown 渲染 | 终端中的语法高亮、表格布局 | 中 | 前端 Markdown 渲染经验可参考 |

---

### 需求 R6: 桌面应用（最终形态）

**User Story:** AS 普通用户，I want 通过双击安装 .exe 就能使用 AI 编程工具，so that 无需配置开发环境即可使用。

#### 验收标准

1. 系统 SHALL 提供 Windows .exe 安装包
2. 系统 SHALL 提供图形化聊天界面（非终端）
3. 系统 SHALL 支持系统托盘常驻
4. 系统 SHALL 提供项目文件树侧边栏
5. 系统 SHALL 支持代码 Diff 可视化对比
6. 系统 SHALL 提供设置面板（API Key、模型选择等配置）
7. 系统 SHALL 支持系统通知

#### 需要掌握的知识

| 知识领域 | 具体内容 | 难度 | 与你现有技能的关系 |
|----------|----------|------|---------------------|
| Electron | Chromium 嵌入、主进程/渲染进程 IPC | 中 | 前端即 Vue，天然契合 |
| Tauri | Rust 基础、Tauri API、前端通信 | 高 | Vue 前端可直接复用 |
| Vue 3 | Composition API、Pinia 状态管理、Vite 构建 | 低 | 你的核心技能 |
| 代码编辑器组件 | Monaco Editor / CodeMirror 集成 | 中 | Vue 组件封装经验 |
| 打包/签名 | electron-builder / Tauri bundler、代码签名 | 中 | Maven/Gradle 打包概念类似 |
| Windows 安装器 | NSIS / WiX Toolset / Inno Setup | 中 | 无直接关联，工具化学习 |

---

### 需求 R7: 安全与权限控制

**User Story:** AS 用户，I want Agent 在安全可控的范围内运行，so that AI 不会执行危险操作且不泄露凭据。

#### 验收标准

1. 系统 SHALL 实现命令执行白名单/黑名单策略
2. 系统 SHALL 禁止执行系统管理类危险命令
3. 系统 SHALL 在文件删除操作前请求用户确认
4. 系统 SHALL 隔离 Agent 执行环境与用户系统环境
5. 系统 SHALL 对 API Key 进行加密存储
6. 系统 SHALL 提供操作日志和回滚能力
7. 系统 SHALL 过滤 LLM 响应中的凭据泄露（API Key、Token 等明文不得出现在对话输出中）
8. 系统 SHALL 禁止网络隧道命令（ssh -L/-R、端口转发、SOCKS 代理等），防止 Agent 被用作跳板机
9. 系统 SHALL 保护敏感目录（.ssh/、.gnupg/、.aws/ 等）不被 Agent 读取，读操作需额外确认

#### 需要掌握的知识

| 知识领域 | 具体内容 | 难度 | 与你现有技能的关系 |
|----------|----------|------|---------------------|
| 命令沙箱 | 子进程权限控制、chroot/容器隔离 | 高 | Spring Security 权限思想可迁移 |
| 文件权限 | 路径白名单、操作审计 | 中 | Java 安全管理器 (SecurityManager) |
| 加密存储 | AES 加密、Keychain/凭据管理器 | 中 | Java JCE 加密框架 |
| 审计日志 | 操作记录、日志轮转 | 低 | Logback/Log4j 经验 |

---

### 需求 R8: 配置与会话管理

**User Story:** AS 用户，I want 持久化保存配置和对话历史，so that 可以随时恢复之前的工作上下文。

#### 验收标准

1. 系统 SHALL 支持 JSON/YAML 配置文件
2. 系统 SHALL 持久化对话历史到本地数据库
3. 系统 SHALL 支持多会话切换
4. 系统 SHALL 支持会话导入/导出
5. 系统 SHALL 支持代理配置（HTTP/HTTPS/SOCKS）

#### 需要掌握的知识

| 知识领域 | 具体内容 | 难度 | 与你现有技能的关系 |
|----------|----------|------|---------------------|
| 本地数据库 | SQLite、LevelDB、LokiJS | 低 | SQL 知识完全通用 |
| 序列化/反序列化 | JSON Parser、Schema 校验 | 低 | JSON/Jackson 经验丰富 |
| 代理配置 | HTTP 代理、TLS 配置 | 低 | Java 网络编程经验 |

---

### 需求 R9: 模型管理与本地 LLM 支持

**User Story:** AS 开发者，I want 能灵活切换不同的大语言模型（包括本地运行的 Ollama 模型），so that 我可以根据场景选择性价比最优的模型，且在没有网络的环境下也能使用 AI 编程助手。

#### 验收标准

1. 系统 SHALL 支持通过配置文件切换预置的云端模型（通义千问、DeepSeek、智谱 GLM、Moonshot、OpenAI 等）
2. 系统 SHALL 支持自定义 Provider（用户指定 baseURL + apiKey + model）
3. 系统 SHALL 支持对接 Ollama 本地模型（通过 Ollama 的 OpenAI 兼容端点）
4. 系统 SHALL 在 apiKey 为空时不发送 Authorization 头（Ollama 默认无鉴权）
5. 系统 SHALL 允许在对话运行时动态切换模型（/model 命令）
6. 系统 SHALL 支持列出可用模型和当前使用的模型（/models 命令）
7. 系统 SHALL 验证模型连接可用性（快速 ping 检查 /models 端点）
8. 系统 SHALL 将模型配置持久化到配置文件，下次启动时自动加载

#### 需要掌握的知识

| 知识领域 | 具体内容 | 难度 | 与你现有技能的关系 |
|----------|----------|------|---------------------|
| Ollama | 本地 LLM 运行平台，通过 `ollama pull qwen2.5:7b` 拉取模型 | 低 | 类似 Docker 镜像管理 |
| Ollama API | 提供 OpenAI 兼容端点 `http://localhost:11434/v1` | 低 | 与云端 API 完全相同的格式 |
| 模型切换策略 | 不同模型的能力差异、价格差异、适用场景 | 中 | 理解模型能力的 trade-off |
| 无鉴权 API | Ollama 默认无 API Key，需处理 Authorization header 的条件发送 | 低 | 条件逻辑，Java/TS 基础 |

#### Ollama 简介（Java + Vue 开发者视角）

Ollama 是一个在本地运行大语言模型的工具，类比 Docker：
- `ollama pull qwen2.5:7b` 类似于 `docker pull image`
- `ollama run qwen2.5:7b` 类似于 `docker run`
- Ollama 启动后在 `localhost:11434` 提供 REST API，并提供 OpenAI 兼容端点 `/v1`

Ollama 的 OpenAI 兼容端点意味着：代码中只需把 `baseURL` 从 `https://api.deepseek.com/v1` 改为 `http://localhost:11434/v1`，apiKey 传任意非空字符串（如 "ollama"），其余逻辑完全不变。

#### 配置文件扩展

```json
// ~/.ai-coding-tool/config.json 新增 providers 和 activeProvider 字段
{
  "defaultProvider": "ollama-qwen",
  "providers": {
    "deepseek": {
      "type": "openai-compatible",
      "baseURL": "https://api.deepseek.com/v1",
      "apiKey": "${DEEPSEEK_API_KEY}",
      "model": "deepseek-chat",
      "description": "DeepSeek 云端模型"
    },
    "ollama-qwen": {
      "type": "openai-compatible",
      "baseURL": "http://localhost:11434/v1",
      "apiKey": "ollama",
      "model": "qwen2.5:7b",
      "description": "本地 Ollama 通义千问 2.5 7B"
    },
    "ollama-llama": {
      "type": "openai-compatible",
      "baseURL": "http://localhost:11434/v1",
      "apiKey": "ollama",
      "model": "llama3:8b",
      "description": "本地 Ollama Llama 3 8B"
    }
  }
}
```

---

## 总体知识体系总结

### 你已有的优势技能（可直接复用）

- **Java 面向对象设计**：Agent 架构、状态机、设计模式
- **Vue 前端开发**：桌面 UI 层（无论 Electron 还是 Tauri）
- **SQL/数据库**：会话持久化
- **Git 工作流**：版本控制工具设计
- **项目工程化思维**：Maven/Gradle 构建、依赖管理概念
- **REST API 设计**：LLM API 对接理解

### 需要新学的内容（按优先级排列）

| 优先级 | 知识 | 学习曲线 | 原因 |
|--------|------|----------|------|
| P0 | LLM API 协议与 Function Calling | 1-2 周 | 核心依赖，必须首先掌握 |
| P0 | Agent Loop 架构设计 | 1-2 周 | 核心逻辑 |
| P1 | Node.js / TypeScript 基础 | 2-3 周 | 如果选择 TS 技术栈 |
| P1 | Prompt Engineering | 持续学习 | 决定 AI 表现质量 |
| P2 | TUI 终端界面框架 | 1 周 | 第一阶段的交付界面 |
| P2 | 进程管理与安全沙箱 | 1-2 周 | 工具执行的基础 |
| P3 | Electron 或 Tauri | 2-4 周 | 最终 .exe 交付 |
| P3 | 代码签名与安装包制作 | 1 周 | 发布环节 |

### 推荐学习路径

```
第 1-2 周：LLM API 基础 → 简单对话 Demo
第 3-4 周：Agent Loop + 基础工具（文件读写）
第 5-6 周：完整工具系统 + CLI 界面
第 7-8 周：项目上下文 + 代码搜索
第 9-10 周：安全系统 + 会话管理
第 11-12 周：模型管理 + 本地模型（Ollama）支持
第 13-16 周：桌面应用封装（Vue + Electron/Tauri）
第 17-18 周：打包、签名、安装器制作
```

---

## 双技术栈详细方案

已决定 TypeScript 和 Java 两个技术栈同时并行开发，各建独立目录。

### 方案 A: TypeScript + Vue + Tauri (`ai-coding-tool-ts/`)

| 层级 | 技术 | 理由 |
|------|------|------|
| Agent 核心 | TypeScript (Node.js) | AI 工具链最成熟，npm 生态丰富 |
| CLI 界面 | Ink (React-based TUI) | 主流 CLI AI 工具（opencode, claude code）同款方案 |
| 桌面 UI | Vue 3 + Pinia + Vite | 你的核心技能，100% 复用 |
| 桌面壳 | Tauri 2.x | 轻量（~5MB），Rust 保底性能 |
| 打包 | Tauri Bundler + NSIS | 原生 .exe/.msi 生成 |

**TS 方案需要新学的核心知识**：
- TypeScript/Node.js 环境与工具链
- Ink (React-based) 终端渲染
- Tauri 基础（少量 Rust 知识）

### 方案 B: 纯 Java 技术栈 (`ai-coding-tool-java/`)

| 层级 | 技术 | 理由 |
|------|------|------|
| Agent 核心 | Java 21 + 原生 HTTP Client | 你最熟悉，零新语言学习 |
| CLI 界面 | JLine3 + Picocli | Java 成熟命令行框架 |
| 桌面 UI | JavaFX 21 + FXML | Java 官方 UI 框架 |
| 桌面打包 | jpackage + WiX | JDK 原生打包工具，生成 .exe/.msi |
| 本地存储 | H2 / SQLite (JDBC) | 嵌入式数据库 |

**Java 方案需要新学的核心知识**：
- LLM HTTP API 协议细节（OpenAI 兼容格式）
- Agent Loop 架构模式（语言无关）
- JLine3 终端 UI 库
