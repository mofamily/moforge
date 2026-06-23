# AI 编程工具 - 学习指南

本文档面向 Java + Vue 背景的开发者，帮助你理解 AI 编程工具（如 Claude Code、opencode）的工作原理。

---

## 1. AI 编程工具是什么

AI 编程工具是一个运行在你本地的程序，它把你的自然语言指令发送给大语言模型（LLM），LLM 返回代码修改建议和要执行的操作，工具再把这些操作实际执行出来。

最简单的理解：它是一个"AI 大脑 + 手"的组合。大脑是 LLM，手是文件读写、命令执行等工具。

```
你（用户）                  工具                    LLM（云端）
   │                        │                       │
   │ "帮我写个登录接口"       │                       │
   │──────────────────────>│                       │
   │                        │   把项目上下文 +      │
   │                        │   你的指令构造成       │
   │                        │   消息发送给 LLM       │
   │                        │─────────────────────>│
   │                        │                       │
   │                        │   LLM 思考后返回：     │
   │                        │   "我先看看项目结构"   │
   │                        │   + 调用 ls 工具      │
   │                        │<─────────────────────│
   │                        │                       │
   │                        │   工具执行 ls 命令     │
   │                        │   把结果返回 LLM       │
   │                        │─────────────────────>│
   │                        │                       │
   │                        │   LLM: "我看到了      │
   │                        │   src/controller/     │
   │                        │   我来创建新的文件"    │
   │                        │   + 调用 write 工具   │
   │                        │<─────────────────────│
   │                        │                       │
   │                        │   工具写入文件         │
   │   "已创建 LoginController.java"               │
   │<──────────────────────│                       │
```

---

## 2. 核心概念

### 2.1 LLM（大语言模型）

LLM 是一个能理解和生成自然语言及代码的 AI 模型。它运行在云端（如阿里云、DeepSeek 的服务器），你通过 HTTP API 调用它。

**你不需要自己训练模型**，只需要通过 API 调用现有的模型：
- 通义千问 (Qwen) — 阿里提供，国内访问快
- DeepSeek — 深度求索，性价比高
- 智谱 GLM — 清华系，学术背景强

### 2.2 Function Calling / Tool Calling

这是让 LLM 能"做事情"的关键技术。

普通对话中，LLM 只能返回文字。Function Calling 让它能返回一个结构化的指令，告诉程序"我要调用某个函数"。

```
// LLM 返回的不是文字，而是：
{
  "tool_calls": [{
    "function": {
      "name": "read_file",       // 要调用的工具名
      "arguments": "{            // 参数
        \"path\": \"src/main/java/com/example/UserController.java\",
        \"offset\": 0,
        \"limit\": 50
      }"
    }
  }]
}
```

程序收到这个指令后，真正去执行 `read_file` 函数，把结果反馈给 LLM，LLM 再决定下一步。

### 2.3 Agent Loop（Agent 循环）

这是 AI 编程工具的核心运行逻辑，称为 **ReAct 模式**（Reasoning + Acting）：

```
循环 {
  1. LLM 思考（Reasoning）：分析用户需求，决定下一步做什么
  2. 工具执行（Acting）：调用文件读写、命令执行等工具
  3. 结果观察（Observing）：把工具执行结果反馈给 LLM
  4. 如果 LLM 认为任务完成 → 退出循环
     否则 → 回到步骤 1
}
```

**类比**：就像你让一个实习生帮你改代码，他先看一下项目结构(ls)，再看看代码(grep)，想清楚后修改(edit)，最后告诉你做完了。

### 2.4 Token

LLM 不是逐字阅读的，它把文本切成小块叫 token。中文一个字约等于 1-2 个 token，英文一个单词约等于 1-2 个 token。

- 每个 LLM 有上下文窗口限制（如 Qwen 最长 128K tokens，DeepSeek 最长 128K tokens）
- 上下文窗口 = 你发的消息 + LLM 回复 + 工具结果，全部算在内
- Token 管理是 AI 工具的核心挑战：对话越长，越容易超出限制

### 2.5 流式响应（Streaming）

正常的 HTTP 请求是"一次性返回全部结果"。流式响应是"逐字返回"，让你能看到 LLM 一个字一个字地"写"出来，体验更好。

技术实现：HTTP SSE (Server-Sent Events)，即服务端持续推送数据块。

```
HTTP Response:
data: {"choices":[{"delta":{"content":"我"}}]}

data: {"choices":[{"delta":{"content":"来"}}]}

data: {"choices":[{"delta":{"content":"帮"}}]}

data: {"choices":[{"delta":{"content":"你"}}]}

...逐字输出...
```

---

## 3. 项目中的关键组件

### 3.1 LLM Provider（模型适配层）

作用：统一对接不同的 LLM API。无论是通义千问还是 DeepSeek，上层代码都用同样的接口调用。

**为什么需要这个层**：不同 LLM 服务商的 API 细节不同（鉴权方式、请求格式），这一层负责屏蔽差异。

### 3.2 Tool Registry（工具注册表）

作用：管理所有"可被 LLM 调用的工具"。每个工具包含：
- 名称和描述（告诉 LLM 这个工具干什么）
- 参数定义（JSON Schema 格式，告诉 LLM 需要什么参数）
- 执行函数（真正干活的代码）

### 3.3 Context Manager（上下文管理器）

作用：管理发给 LLM 的消息，控制 token 用量。包括：
- System Prompt（系统指令，告诉 LLM 它是谁、怎么工作）
- 项目结构摘要（让 LLM 了解你的项目）
- 相关代码文件（LLM 需要看到的代码）
- 对话历史（之前的对话记录）

**核心挑战**：如何在有限的 token 窗口内放入最重要的信息。

### 3.4 Security Manager（安全管理器）

作用：防止 LLM 执行危险操作。
- 命令黑名单（rm -rf、shutdown 等）
- 路径白名单（只能在项目目录内操作）
- 操作确认（删除文件前需要用户批准）

---

## 4. 与你已有知识的关系

| 你已有的知识 | 在 AI 工具中的对应 |
|-------------|-------------------|
| Java HTTP Client | LLM API 调用（HTTP POST 请求） |
| Spring MVC Controller | LLM Provider 接口设计 |
| Vue 组件化 | TUI 的组件化渲染（Ink 用 React 组件，本质类似） |
| Java 设计模式（策略/工厂） | LLM Provider 的策略模式切换不同模型 |
| Git 工作流 | 工具中的 Git 操作封装 |
| JSON 处理 | LLM 请求/响应的序列化 |
| 异常处理 (try-catch) | Agent Loop 中的错误恢复 |

---

## 5. 推荐学习顺序

1. **先看懂**：阅读本项目 `ai-coding-tool-ts/packages/core/src/index.ts` 接口定义，理解有哪些组件
2. **再跑通**：运行 Phase 1 Demo，感受 LLM 对话流程
3. **看真实参考**：浏览 [opencode 源码](https://github.com/anomalyco/opencode) 了解成熟实现
4. **深入 Agent**：理解 Agent Loop 的 ReAct 模式
5. **学 Function Calling**：[OpenAI Function Calling 文档](https://platform.openai.com/docs/guides/function-calling)
