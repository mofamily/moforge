# ai-tool-springai —— Spring AI Alibaba 后端（探路 / 学习栈）

> 这是 `ai-coding-tool-java` 下的一个 **独立 Maven 模块**
> ，用 [Spring AI Alibaba](https://github.com/alibaba/spring-ai-alibaba)（底层 Spring AI 1.1.x）重写一份能 **零改动驱动现有
Vue 前端**的本地 AI 编程助手后端。
>
> 定位：学习框架 + 探路新技术栈的试验田。与 `ai-tool-core`（自研 AgentLoop）并存，三套后端（TS server / Java 自研 / Python
> deepagent / 本模块）可自由切换。

---

## 1. 它是什么 / 为什么

| 维度   | 说明                                                                                          |
|--------|-----------------------------------------------------------------------------------------------|
| 引擎   | Spring AI Alibaba **Agent Framework** 的 `ReactAgent`（Java 版 LangGraph 思路）               |
| 协议   | WebSocket `/ws/chat` + REST `/api/*`，与前端 `ws.ts`/`task.ts` 契约**完全一致**（零改动驱动） |
| 模型   | 配置驱动：DeepSeek / 通义 / OpenAI 兼容 / Ollama 本地，离线优先                               |
| 技能   | **项目自有 Skills 子系统**：应用启动自动扫描 `skills/` 目录载入，按意图渐进式披露             |
| 本地化 | 配置与向量库落本地文件（`~/.ai-coding-tool/`），贴合 `.exe` 桌面化目标                        |
| MCP    | Spring AI 原生 MCP client：把外部 MCP server 工具暴露给 Agent（补齐 Python 端缺失项）         |

---

## 2. 能力对照（三套后端）

| 能力                |       ai-tool-core（自研）       |    Python deepagent    |               **ai-tool-springai**               |
|---------------------|:--------------------------------:|:----------------------:|:------------------------------------------------:|
| 零改动驱动前端      |                ✅                |           ✅           |                        ✅                        |
| 多模型 provider     |                ✅                |           ✅           |                        ✅                        |
| 文件/命令工具       |                ✅                |           ✅           |            ✅（含路径守卫 + HITL 门）            |
| 任务规划 + 嵌套步骤 |                ✅                |           ✅           |              ✅（LLM 拆步 + 拍平）               |
| HITL 授权门         |      ✅（resolveInterrupt）      |           ✅           |     ✅（Future 阻塞 + `task_plan_confirm`）      |
| 会话记忆            | ✅（Topic/Thread/Memory 三件套） |  ✅（自包含 prompt）   | ✅（滚动窗口，可升级 `MessageWindowChatMemory`） |
| RAG                 |       ✅（真实 embedding）       |           ✅           |         ✅（`SimpleVectorStore` 本地化）         |
| **Skills 子系统**   |            🚧 开发中             |           ❌           |          ✅（启动自动载入 + 渐进披露）           |
| **MCP 通道**        |         ✅（McpManager）         |           ❌           |           ✅（Spring AI 原生 client）            |
| Agent 编排框架      |          自研 AgentLoop          | deepagents `.stream()` |           Spring AI Alibaba ReactAgent           |

---

## 3. 关键 Spring AI Alibaba 技术点

- **`ReactAgent`**：`ReactAgent.builder().model(chatModel).instruction(sys).tools(toolCallbacks).build()`，每步一个 ReAct
  循环（`agent.call(prompt)` 返回 `AssistantMessage`）。
- **`ChatClient` / `ChatModel`**：运行时按 `config.json` 的 provider 构建 OpenAI 兼容 / Ollama 模型（无需重启）。
- **`ToolCallback` / `ToolCallbackProvider`**：工具实现 `ToolCallback` 接口；MCP 工具由 `SyncMcpToolCallbackProvider`
  适配为同一接口，统一注入 Agent。
- **Agent Skills（渐进式披露）**：项目自有 skills 目录，启动时载入，按意图把相关技能指令注入 system 提示——类比 Spring AI
  Alibaba 1.1.2 的 `Agent Skills` 思路（按需加载、降低 token）。
- **MCP 一等公民**：`McpClient.sync(transport).build()` 连接 stdio MCP server，远程工具即插即用。

---

## 4. 构建与运行

> ⚠️ 依赖安装由你本地执行（AI 不替你跑 `mvn install`）。

```bash
# 在 ai-coding-tool-java 根目录
mvn -pl ai-tool-springai -am install -DskipTests
# 运行（端口 3001，与前端约定一致）
mvn -pl ai-tool-springai spring-boot:run
```

启动后日志会打印 `技能加载完成：共 N 个`，确认 Skills 子系统生效。

### 4.1 配置（`~/.ai-coding-tool/config.json`）

与 `ai-tool-core` / `deepagent` **共享同一份文件**。示例：

```json
{
    "activeProvider": "deepseek",
    "providers": [
        {
            "name": "deepseek",
            "type": "openai",
            "apiKey": "sk-xxx",
            "baseUrl": "https://api.deepseek.com/v1",
            "chatModel": "deepseek-chat"
        }
    ],
    "contextWindowTurns": 50,
    "ragEnabled": false,
    "taskPlanningEnabled": true,
    "skillsDir": "~/.ai-coding-tool/skills",
    "workspaceRoot": "",
    "mcpServers": []
}
```

### 4.2 前端连接

前端 `Vite` 开发服务器（`1421`）的 WS 代理指向 `ws://localhost:3001/ws/chat`。本模块与 TS server / Python deepagent
**共用同一份前端**，无需改动。

### 4.3 Skills 目录约定

- 内置示例：`src/main/resources/skills/*.md`（打包后也能加载）。
- 外部扩展：`~/.ai-coding-tool/skills/*.md` 或 `*.json`，启动时扫描载入。
- 技能文件格式（Markdown frontmatter）：

  ```markdown
  ---
  name: code-review
  description: 审查代码，给出风险与改进建议
  triggers: 审查,review,代码质量
  ---
  你的指令正文：当用户请求代码审查时，按如下步骤……
  ```

---

## 5. 已知边界 / 后续

- 会话记忆当前为轻量滚动窗口；可升级为 Spring AI Alibaba 的 `MessageWindowChatMemory` + `MessageChatMemoryAdvisor`。
- RAG 默认关闭，需在 `config.json` 开启 `ragEnabled` 且 provider 支持 embedding。
- 规划用「关键词 + 长度」启发式（零额外 LLM 调用）；LLM 精判可作为增强。
- 危险命令（如 `rm -rf /`、格式化）在工具层被拒绝；需确认的步骤走 HITL 授权门。

---

> 文档未提交（git 由你负责）。相关技术调研见 VitePress「Spring AI 调研」与「Java Spring AI Alibaba 后端」导航。
