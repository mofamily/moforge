# Java Spring AI Alibaba 后端（ai-tool-springai）

> 用 [Spring AI Alibaba](https://github.com/alibaba/spring-ai-alibaba)（底层 Spring AI 1.1.x）重写的一份**零改动驱动现有 Vue 前端**的本地 AI 编程助手后端。
> 它是 `ai-coding-tool-java` 下的独立 Maven 模块，定位为「学习框架 + 探路新技术栈」的试验田，与 `ai-tool-core`（自研 AgentLoop）并存。

## 1. 为什么是 Spring AI Alibaba

- **Spring AI（官方）** 是地基（最新稳定 1.1.x GA），解决「怎么接模型」。
- **Spring AI Alibaba** 是盖在地基上的 **Agent 编排层（Java 版 LangGraph）**：`Graph Core` + `Agent Framework`（含 `ReactAgent`、Sequential/Parallel/Routing/Loop），内置 Context Engineering、HITL、Agent Skills。
- 因此「做一个真正的 Agent 后端，Spring 生态目前最现代、生产就绪的选择就是 Spring AI Alibaba」。

技术调研背景见 [《Spring AI 技术栈调研》](/spring-ai/)。

## 2. 架构总览

```
前端 (Vue, 1421)
   │  WS /ws/chat?sessionId=   REST /api/*
   ▼
AgentWebSocketHandler ──► AgentService（编排：意图→规划→HITL门→逐步执行）
                              │
        ┌─────────────────────┼─────────────────────┐
        ▼                     ▼                     ▼
  IntentAnalyzer        TaskPlanner          ReactAgentFactory
  (关键词+长度)         (LLM 拆步+拍平)       (构建每步 ReactAgent)
                                                    │
                       ┌────────────────────────────┼──────────────────┐
                       ▼                    ▼                       ▼
                  BuiltinTools        SkillService              RagService
                  (文件/命令/工具)     (启动自动载入)            (SimpleVectorStore)
                       │                                          │
                       └──── BroadcastingToolCallback ──► WS 下发 tool_start/tool_end
```

包结构：`config`（配置/多模型/WebSocket/MCP）· `agent`（编排/规划/HITL/逐步执行）· `ws` · `skill` · `memory` · `rag` · `tools` · `rest` · `model`（协议）。

## 3. 能力对照（三套后端）

| 能力 | ai-tool-core（自研） | Python deepagent | **ai-tool-springai** |
|------|:---:|:---:|:---:|
| 零改动驱动前端 | ✅ | ✅ | ✅ |
| 多模型 provider | ✅ | ✅ | ✅ |
| 文件/命令工具 | ✅ | ✅ | ✅（路径守卫 + HITL 门） |
| 任务规划 + 嵌套步骤 | ✅ | ✅ | ✅ |
| HITL 授权门 | ✅ | ✅ | ✅（Future 阻塞 + `task_plan_confirm`） |
| 会话记忆 | ✅（三件套） | ✅ | ✅（滚动窗口，可升级 `MessageWindowChatMemory`） |
| RAG | ✅ | ✅ | ✅（`SimpleVectorStore` 本地化） |
| **Skills 子系统** | 🚧 | ❌ | ✅（启动自动载入 + 渐进披露） |
| **MCP 通道** | ✅（McpManager） | ❌ | ✅（Spring AI 原生 client） |
| 编排框架 | 自研 AgentLoop | deepagents 子循环 | Spring AI Alibaba `ReactAgent` |

## 4. 与 deepagent 一一对应的实现

| deepagent（Python） | ai-tool-springai（Java） | 说明 |
|------|------|------|
| `runner._stream_session` | `AgentService.handleUserMessage` | WS 线程异步编排 |
| `IntentAnalyzer`（关键词兜底） | `IntentAnalyzer.requiresPlan` | 长文本/序列词 → 规划 |
| `TaskPlanner`（LLM 拆步拍平） | `TaskPlanner.plan` | JSON 步骤树 → 线性 `PlanStep(depth/path/parentStepId)` |
| `confirmation_policy` | `ConfirmationPolicy.needsApproval` | 危险/命令步骤 → 需确认 |
| HITL `task_plan_confirm` 阻塞门 | `WsSessionRegistry.newPlanConfirm().get()` | Future 阻塞，前端确认后继续 |
| `_map_chunk` 流式映射 | `BroadcastingToolCallback` | tool_start/tool_end 事件 |
| `SkillLoader`/`skill 目录` | `SkillService` + `SkillLoader` | 启动自动载入 `.md`/`.json` |
| `RagService`（SimpleVectorStore 类比） | `RagService` | 本地向量库检索增强 |

> 前端契约（事件 type、字段、复杂度字符串枚举、嵌套渲染、`isRetryNoise`）与 [《Python 后端·架构与前端契约》](/python/架构与前端契约) 完全一致。

## 5. Skills 子系统（用户重点需求）

满足「**agent 启动的时候自己载入相关的技能**」：

1. **启动时扫描**（`@PostConstruct`）：
   - jar 内置示例 `resources/skills/*.md`（打包后也能加载）；
   - 外部目录 `config.json#skillsDir`（默认 `~/.ai-coding-tool/skills`）下所有 `.md` / `.json`。
2. **加载器** `SkillLoader`：解析 Markdown frontmatter（`name/description/triggers/tool_name` + 正文指令）或 JSON 为 `SkillDefinition`。
3. **渐进式披露**：`SkillRegistry.matchForIntent(intent)` 按触发词匹配；`SkillService.systemContext()` 注入常驻技能清单，`contextForIntent()` 注入本次相关技能指令到 Agent system 提示。
4. **技能文件示例**：

   ```markdown
   ---
   name: code-review
   description: 审查代码，给出风险与改进建议
   triggers: 审查,review,代码质量
   ---
   当用户请求代码审查时，按以下维度检查：安全性、空指针、并发、可读性……
   ```

## 6. MCP 客户端集成（补齐 Python 端缺失项）

展示 Spring AI 的 **MCP 一等公民**能力：

- 读取 `config.json#mcpServers` 中 `enabled` 的 server，用 `McpClient.sync(StdioClientTransport).build()` 连接 stdio MCP server；
- 远程工具经 `SyncMcpToolCallbackProvider` 适配为 `ToolCallback`，由 `ReactAgentFactory` 统一注入 Agent；
- 无任何 enabled server 时返回空 provider，不影响主链路。

`config.json` 片段：

```json
{
  "mcpServers": [
    { "name": "fs", "enabled": true, "command": "npx",
      "args": ["-y", "@modelcontextprotocol/server-filesystem", "C:/project"], "env": {} }
  ]
}
```

## 7. 构建与运行

> 依赖安装由你本地执行（AI 不替你跑 `mvn install`）。

```bash
mvn -pl ai-tool-springai -am install -DskipTests
mvn -pl ai-tool-springai spring-boot:run   # 端口 3001
```

启动后日志 `技能加载完成：共 N 个` 表示 Skills 子系统生效。前端共用同一份 Vue（WS 代理 `ws://localhost:3001/ws/chat`），无需改动。

完整说明见模块 `README.md`。

## 8. 对照启示（给后续做 Java 后端）

- 本模块证明：用 **Spring AI Alibaba `ReactAgent`** 可完整复刻 deepagent 链路，且原生支持 MCP / Agent Skills，比自研 AgentLoop 更省心。
- 最大差距在**前端协议尚未纳入 MCP 工具通道**——本模块已用 Spring AI 原生 client 把 MCP 工具注入，可作为后续把 MCP 显式暴露给前端的参考。
- 若要把 `ai-tool-core` 升级为 Spring AI Alibaba 引擎，**复用现有 WS / controller / 前端契约即可**，不必重写协议层。

> 文档未提交（git 由你负责）。
