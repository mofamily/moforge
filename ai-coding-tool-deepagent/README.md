# ai-coding-tool-deepagent

基于 **LangChain `deepagents`** 的「类 Claude Code」本地 AI 编程助手后端（Python 实现）。
它是现有 `ai-coding-tool-ts` / `ai-coding-tool-java` 项目的**新增 Python 模块**，目标：
**不修改现有 Vue 前端一行代码**，即可用 Python 版 deepagents 引擎驱动它。

> 这不是语言切换，而是新增一条 Python 技术栈的实现，沿用项目「多栈对照」的思路。

---

## 1. 与现有前端的关系

前端（`packages/web`）通过 Vite 代理把 `/api` 和 `/ws` 转发到 `localhost:3001`，
且前端**没有任何 `.env` 配置**、地址完全由代理决定。因此本模块只要监听 `3001`
（或任意端口并让代理指向它），提供兼容的 `/api/**` 与 `/ws/chat`，前端即可零改动接入。

REST + WS 协议严格对齐 `packages/web/server`（`/api/health`、`/api/chat/send`、
`/api/chat/cancel`、`/api/chat/messages`、`/api/chat/task-state`、`/api/config`、
`/api/workspaces*`、`/api/project/*`、`/api/memory/*`、`/api/stats`、`/ws/chat`）。
WS 事件 `type` 字段对齐 `packages/web/src/types/ws.ts`。

---

## 2. 目录结构

```
ai-coding-tool-deepagent/
├── requirements.txt          # 依赖（deepagents / fastapi / langchain-openai …）
├── .env.example              # 环境变量模板（复制为 .env 填写）
├── AGENTS.md                 # 默认长期记忆（deepagents memory 加载）
├── README.md
└── app/
    ├── main.py               # FastAPI 入口（装配路由 + WS + 可选托管前端 dist）
    ├── auth.py               # 可选 AUTH_TOKEN 鉴权
    ├── config.py             # Provider / AppConfig，持久化 ~/.ai-coding-tool/config.json
    ├── models.py             # 数据模型 + WS 事件构造器
    ├── agent/
    │   ├── engine.py         # create_deep_agent 组装（模型 + 工具 + 提示 + 记忆）
    │   ├── tools.py          # 文件/Shell 工具（路径穿越防护 + HITL 审批）
    │   └── runner.py         # 跑 agent，把流式事件映射为前端 WS 协议
    ├── routes/               # REST 路由（health/config/workspaces/project/chat/memory/stats）
    ├── ws/chat_ws.py         # WebSocket /ws/chat
    ├── session/manager.py    # 会话/事件总线/中断/workspace 持久化
    └── util/                 # path（穿越防护）/ filesystem（tree/glob/grep）
```

---

## 3. 环境准备（由你本地执行；AI 不会替你跑 install）

```bash
cd ai-coding-tool-deepagent
python -m venv .venv
# Windows 激活：
.venv\Scripts\activate
# 安装依赖
pip install -r requirements.txt
```

> 安装后请用 `pip show deepagents` 确认版本，并对照
> https://docs.langchain.com/oss/python/deepagents/overview 核对 API（deepagents 仍在快速迭代）。

---

## 4. 配置

两种方式二选一（前端优先级更高）：

- **环境变量**（`.env`）：`DEEPSEEK_API_KEY`、`QWEN_API_KEY`、`AUTH_TOKEN`（可选）、`HOST`/`PORT`。
- **前端 UI**：设置页 `/api/config` 持久化到 `~/.ai-coding-tool/config.json`，
  聊天时随 `/api/chat/send` 的 `config` 一起下发（providerId / apiKey / model / baseURL）。

内置 provider：`deepseek`（默认）、`qwen`（通义，OpenAI 兼容）、`ollama-qwen`（本地，隐私优先）。
本地 Ollama 需先起服务：`ollama serve` 且 `baseURL=http://localhost:11434/v1`。

---

## 5. 运行

```bash
# 方式 A：uvicorn
uvicorn app.main:app --host 127.0.0.1 --port 3001

# 方式 B：直接
python -m app.main
```

接入前端（任选其一）：
1. **停掉 TS server**，直接跑本模块（同为 3001），前端 Vite 代理自然指向它；
2. 或修改 `packages/web/vite.config.mjs` 的 `/api`、`/ws` 代理 target 到本模块端口；
3. 生产：若 `ai-coding-tool-ts/packages/web/dist` 存在，本模块会同源托管 SPA。

---

## 6. 权限预设与 HITL（人工确认）

聊天 `config.permissionPreset` 决定敏感操作是否需要确认：
`autonomous`（从不）/ `balanced`（仅 dangerous：执行命令、删除）/ `cautious`（写+执行）/ `strict`（全部含只读）。
写文件、执行命令等敏感工具会在工具内部**阻塞等待**前端 `interrupt` 弹窗的 `interrupt_result`，
确认或拒绝后才继续；勾选「记住」会写入本次会话的信任授权（`trust_list`）。

---

## 7. 待验证点核对状态（2026-08-19 复核官方文档 `docs.langchain.com/oss/python/deepagents`）

以下 4 点首次 `pip install` 跑通后请仍重点核对（deepagents 仍在快速迭代），但截至本日已对照官方文档复核，方向正确：
1. ✅ **流式事件形状**已确认：v2 格式下每个 chunk 是 `{type, ns, data}` 字典，
   `stream_mode=["updates","messages"]` + `subgraphs=True` + `version="v2"` 正确；
   messages 模式 `data=(token, metadata)`，`token.content`（`AIMessageChunk`）即文本增量。
   `runner.py` 已兼容 `(ns, chunk)` 元组与 dict 两种形态。
2. ✅ **`memory=` 参数**已确认：官方明确 "Memory uses `AGENTS.md` files passed through the `memory` parameter"。
   `engine.py` 已传 `memory=[AGENTS.md 路径列表]`；`TypeError` 时自动降级重试。
3. ✅ **模型绑定**已确认：传 `ChatOpenAI(...)` 实例（OpenAI 兼容：deepseek / 通义 / ollama 走 `base_url`）合法；
   不传 `baseURL` 时退回模型字符串（如 `ollama:...`）。
4. 🟡 **HITL** 当前走「工具内阻塞 + WS 中断回传」（已验证可行、与前端 `interrupt` 协议对齐）；
   官方另有原生 `interrupt_on={"edit_file": True}`（基于 LangGraph interrupt），可作为后续升级项。

### 7.1 推荐升级项（接入 deepagents 原生能力，v2 规划）
- **任务规划用 `TodoListMiddleware`**：`from langchain.agents.middleware import TodoListMiddleware`，
  传给 `create_deep_agent(middleware=[TodoListMiddleware()])` 即获得原生 `write_todos` 工具，
  可把 v1「用工具调用合成步骤」升级为 deepagents 内部真实 `task_plan` / `task_step`（见 §8 ❌ 项）。
  注意：自 v0.7 起 task planning 为 opt-in，必须显式传 `TodoListMiddleware`。
  ✅ **已实装（opt-in）**：`config.json` 的 `nativeTaskPlanning`（默认 `false`）；置 true 后
  `engine.py` 会传入 `TodoListMiddleware()`。已实测：中间件位于 `langchain.agents.middleware`，
  挂载后 graph 中确实出现 `write_todos` 相关节点。UI 的 `task_plan`/`task_step` 仍由
  `planning.py` 统一产出，避免与原生 todos 重复下发或解析流式半截 JSON。
- **文件系统用 `FilesystemMiddleware`**：`from deepagents.middleware import FilesystemMiddleware`，
  自带后端 + 路径 allowlist（`tools=["read_file","ls","glob","grep"]`，`read_file` 必含，否则建 agent 抛 `ValueError`）。
  当前 v1 自研路径防护工具与之等价且保证前端工具名一致，故保留自定义；如需削减代码量可后续替换。

---

## 8. 当前范围与限制

- ✅ 完整：健康检查、聊天 send/cancel、WS 流式事件、config、workspaces CRUD、
  project 文件树/读写/目录/默认工作区/初始化、轻量 git 接口、路径穿越防护。
- ✅ v2 已实装（原 v1 stub，不再是空返回）：
  - `/api/chat/apply-diff`：真实写入文件（强制限定工作目录内，越界 403；写后广播 `file_changed`）。
  - `thoughts`：会话内思考记录持久化（GET / POST / hide）。
  - `replay-events`：回放本会话近期 WS 事件（自动过滤高频心跳）。
  - `tool-rerun`：按 `toolCallId` 或 `toolName + params` 重跑工具，复用会话权限预设与超时。
  - `semantic-search`：接入 RAG（zvec）语义检索；无索引 / 无 embedding 时带原因优雅降级。
  - `/api/stats`：**真实**用量统计 —— 优先取模型回传 `usage_metadata`（estimated=false），
    否则用估算兜底（estimated=true）；返回 `rows` + `totals`，并真正下发 `cost_update` 事件。
  - `/api/memory/profile`：解析 `AGENTS.md` 返回真实条目；新增 `POST /entry` 追加、
    `DELETE` 清空（先写 `AGENTS.md.bak` 备份）。
- ✅ 跨会话长期记忆自动回写：配置项 `memoryAutoWriteback` 开启后，仅当用户**显式**说
  「记住…」时才写入 `AGENTS.md`（默认关闭，避免对话噪声污染长期记忆）。
- 🟡 仍未做 / 受限：
  - deepagents **原生** `task_plan`（v1 由 `planning.py` 合成步骤，已足够前端展示；
    可开启 `nativeTaskPlanning` 让模型获得原生 `write_todos` 工具）。
  - token 成本的**精确**计费：`app/usage.py` 仅对已收录模型计价，未收录 / 本地 Ollama 记 0，
    宁可低估也不杜撰金额。

---

## 9. 多模态（图片输入）

编码助手原生支持用户附带图片（截图 / 设计稿 / 报错图）发起提问，与现有 Vue 前端协议完全兼容。

**前端协议**（对齐 `packages/web/src/types/ws.ts` 的 `VisionContent`）：
- 带图时 `POST /api/chat/send` 的 `message` 为数组：
  `[{type:"text",text}, ...{type:"image_url",image_url:{url:dataUrl,detail:"auto"}}]`；
  不带图时为纯字符串。图片 `url` 为 base64 `data:` URL。
- 后端 `app/routes/chat.py:_parse_message` 解析出 `(text, image_urls)`，
  并把图片存入 `ChatMessage.images`（`{dataUrl}` 列表）以便前端气泡回显。

**模型能力校验（核心安全点）**：
- `app/config.py:model_supports_vision(provider_id, model, explicit)` 以 `MODEL_CATALOG`
  的 `isVision` 为准；未知模型默认 **不支持**，避免误发图片请求。
- `provider.supportsVision` 字段持久化在 `~/.ai-coding-tool/config.json`，用户可个性化覆盖。
- `app/agent/runner.py:_run_agent` 在构建 agent **之前** 校验：若检测到图片但当前模型不支持
  多模态 → **立即终止**，通过 `error` WS 事件明确告知用户
  （如「当前模型（deepseek-chat）不支持图片输入。请切换到支持多模态的模型（如通义 qwen-max），或移除图片后重试。」），
  **不发起任何模型调用**，随后下发 `done` 结束本轮。
- 若模型支持多模态，则把图片作为 `image_url` 块与文本一起作为首条 user 消息发给模型
  （`detail:"auto"` 由接口侧决定精度）。

---

## 10. 上下文管理（50 轮窗口）

复刻用户设计的「最近 N 轮原样 + 更早压缩」策略（`app/agent/context.py`），阈值可配。

- **阈值配置**：`config.json` 的 `contextWindowTurns`（默认 50），前端 `PUT /api/config` 可写；
  也可在每条 `chat/send` 的 `config.contextWindowTurns` 临时覆盖。
- **窗口行为**：
  - 最近 N 轮（user+assistant 配对）原样注入模型，保真；
  - 超过 N 轮的更早历史，压缩为一条摘要注入在消息最前：
    - 优先用**本地 Ollama 模型**压缩（隐私优先，历史不送云端）；
    - 本地模型不可用时降级为**抽取式摘要**（保留首尾），`context_hint` 标注压缩方式。
- **历史持久化**：每轮助手文本在 `finally` 中回写 `session.messages`，使下一轮能复用完整上下文
  （取消/异常也保留已产出部分）。
- **可观测**：下发 `context_hint`（窗口说明 / 压缩轮数）与 `context_usage`（historyTokens / totalTokens /
  retrievedTurns 等估算）两类 WS 事件，前端顶部上下文用量面板可直接展示。
- **与 deepagents 的关系**：不启用 deepagents 原生 memory/summary 裁剪，上下文完全自行管理，
  以便阈值可解释、可配置，并向前端下发用量事件。

---

## 11. RAG 检索（zvec）

基于 zvec（阿里开源、local-first 嵌入式向量引擎）的本地语义检索，对齐决策矩阵「zvec RAG ✅」。

- **Embedding**：复用 OpenAI 兼容端点（与 Java 端 `OpenAICompatibleEmbeddingProvider` 同源）：
  通义 `text-embedding-v3` / Ollama `nomic-embed-text`；deepseek 无公开 embedding 端点 → 不启用。
- **索引**：`index_workspace` 工具遍历工作目录文本文件（跳过 `.git/node_modules/.agent/.venv` 等）
  → 分块（800 字 / 重叠 120）→ 嵌入 → 写入 zvec 集合，持久化在 `<工作目录>/.agent/rag.zvec`
  （离线、隐私优先）。维度按首个 embedding 自适应。
- **检索 / 注入**：每轮自动检索当前问题 top-5 片段，作为「参考知识」前置注入模型上下文
  （mirror Java 自动注入）；同时提供 `retrieve_context` / `index_workspace` 两个工具供 agent 主动调用。
- **开关**：`config.json` 的 `ragEnabled`（默认 true），`PUT /api/config` 可写。
- **优雅降级（重要）**：zvec 是可选依赖，**本模块不主动 `pip install`**（依赖安装由用户本地完成）。
  未安装 / 未建索引 / embedding 失败 时，所有函数安全返回空或说明，绝不导致整轮对话崩溃。

> 启用 RAG 前，请在本机执行：`pip install zvec`，并在设置里把 provider 选为支持 embedding 的
> （通义 / 本地 Ollama）并填好 API Key，然后先调用 `index_workspace` 建立索引。

---

## 12. 技能接入（Skills，deepagents 原生）

对齐决策矩阵「Skills ✅ / 接 deepagents 原生 + 用户个性化 config.json 并存」。采用
Anthropic Agent Skills 模式（渐进式披露）：每个技能是一个含 `SKILL.md` 的目录，模型先看到
技能名+描述，匹配到任务时才用 `read_file` 读取完整说明照做。

### 工作机制
- 通过 `deepagents.middleware.skills.SkillsMiddleware` 加载，`SKILL.md` 的 frontmatter
  （`name` + `description`）以"技能清单"形式注入系统提示；完整正文按需读取。
- **关键实现点**：deepagents 默认 `StateBackend` 是内存态，无法从磁盘加载技能。本模块为技能
  中间件单独挂载一个 `FilesystemBackend`（`virtual_mode=False`，仅对传入的绝对源目录做 `ls` /
  `download_files`），与 agent 主 backend 解耦——避免把内置文件工具切到真实文件系统而绕过自研
  HITL 写权限门禁。已用离线探针验证：`SkillsMiddleware` 能真实读取 `SKILL.md` 并解析出元数据。

### 技能源目录（合并顺序，后者覆盖同名技能）
1. `config.json` 的 `skillsDirs`：用户显式配置（**与用户个性化 config.json 共存**），`PUT /api/config` 可写。
2. 模块内置目录 `<module>/app/agent/skills`（已随模块附 `codebase-orientation`、
   `safe-git-workflow` 两个技能）。
3. 用户既有 WorkBuddy 技能库 `~/.workbuddy/skills`（若存在则自动复用，体现"与用户 config.json 共存"）。

每个源目录应是"包含技能子目录的**父目录**"（每个子目录一个 `SKILL.md`，目录名须等于 `name`）。

### 读取技能正文
`read_file` 已扩展为可在「工作目录 ∪ 所有技能源目录」内解析路径，因此模型能读取工作目录之外的
`SKILL.md`（写操作仍严格限定在工作目录内，不放开）。

### 自定义技能示例（SKILL.md 最小结构）
```markdown
---
name: my-skill
description: 当用户说"…"时使用。一句话讲清做什么+何时用。
license: MIT
---

# My Skill
## 何时使用
- …
## 步骤
1. …
```

### 配置
- `config.json`：`skillsDirs`（字符串数组，绝对目录路径）；留空则仅用内置 + `~/.workbuddy/skills`。
- 例：`PUT /api/config` 传 `{"skillsDirs": ["/abs/path/to/your/skills"]}`。

> 注意：`~/.workbuddy/skills` 含大量 WorkBuddy 既有技能（如 `commit-review`、`agent-browser` 等），
> 仅作为"技能清单"被索引；模型按需读取，不会自动调用它们依赖的专属工具。若想精简清单，
> 可在 `skillsDirs` 里只列你想要的目录（该目录仍会叠加内置技能）。


## 13. 任务规划（意图分析 → 计划 → 确认门 → 逐步执行）

对齐决策矩阵「任务规划 ✅ / 忠实复刻 TS core 的 IntentAnalyzer→TaskPlanner→executePlan」。
核心代码：`app/agent/planning.py`（意图分析器/规划器/确认策略/步骤聚焦 prompt）、
`app/agent/runner.py`（编排）、`app/models.py`（事件构造器）、`app/session/manager.py`
（确认门 Future）、`app/ws/chat_ws.py`（`plan_confirm_result` 回传）。

### 13.1 触发与分流（意图分析）
- `IntentAnalyzer.analyze(message, context_messages)` 先用 LLM 抽取结构化意图
  `{goal, scope{operations,riskLevel}, complexity, requiresPlan, constraints, missingInfo}`；
  LLM 不可用时回退**关键词规则**（创建/读取/删除/运行/搜索等中英文动作词），保证总有可用意图。
- `requiresPlan`：LLM 显式给出则采用；否则启发式兜底——`complex`→需规划，
  `simple`→直跑，含"改变世界"动作（write/delete/run/install/build/modify/create/refactor）→需规划。
- 简单任务（`requiresPlan=false` 或 `taskPlanningEnabled=false`）：走原有**单次 `agent.stream` 直跑**，
  每个工具调用仍成为一个 `task_step`（UI 时间线不变）。

### 13.2 计划生成（嵌套 flatten）
- `TaskPlanner.plan(intent)` 用 LLM 把意图拆成有序、可嵌套步骤（每个含 `description` /
  安全等级 / `complexity(1-10)` / `dependencies` / `subSteps`）；失败回退为**单步计划**。
- `_flatten_steps` 递归展开 `subSteps/children/steps`，分配全局扁平 `index` + `depth` +
  `parent_index` + `path`，既满足顺序执行，又能在前端按 `path` 重组成树。
- **风险词汇对齐 deepagent 自身体系**（与 `tools.TOOL_RISK` / `REQUIRES_APPROVAL` 一致）：
  TS 的 `caution→risky`、`danger→dangerous`、`safe→safe`。

### 13.3 计划级确认门（阻塞）
- 按 `permissionPreset` 决定哪些步骤需用户确认（mirror `REQUIRES_APPROVAL`）：
  `autonomous`→无；`balanced`→`dangerous`；`cautious`→`risky`+`dangerous`；`strict`→全部。
- 命中需确认步骤时，下发 `task_plan_confirm`（`stepsCount` / `pendingCount` /
  `pendingSteps:[{index,title,reason}]`），**阻塞 runner 线程**等待前端
  `plan_confirm_result`。**前端 `useAgent` 已原生支持该阻塞门**（`planConfirming` 态），故
  deepagent 后端必须实现真门，否则 UI 会卡在"等待确认"。
- 用户拒绝 → 清空计划、`ev_done(cancelled=true)` 结束；`cancel` 也会唤醒确认门视为拒绝。
- **步骤内的写/运行审批仍走工具级 HITL `interrupt`**（不在此重复确认），与当前 TS core 设计一致。

### 13.4 逐步执行（聚焦子循环 + 重试）
- 每个计划步骤跑一次**聚焦 `agent.stream`**：prompt 自包含，携带整体目标、约束、完整计划、
  以及已完成步骤的结果摘要（`build_step_prompt`）。
  - 注：deepagents 默认无 checkpointer，跨 `.stream` 调用不持久化消息，故每步以自包含 prompt
    携带上下文，确保连续性与可解释性（mirror TS 多步 ReAct 语义）。
- 步骤状态机：`task_step(running)` → 成功 `task_step(completed)`；异常则带 `retryCount`
  重试（默认 2 次），仍失败 → `task_step(failed)` + `task_pause(reason)` + 其余步骤
  `task_step(skipped)` + `task_done`。
- 全部完成后 `task_done(summary)`，summary 含 `total/done/failed/skipped` 统计。

### 13.5 配置与验证
- `config.json`：`taskPlanningEnabled`（默认 `true`）可整体关闭规划，退化为简单直跑。
- 离线降级：无 `baseURL` / LLM 异常 / JSON 解析失败均走关键词或单步兜底，**规划失败绝不中断主流程**。
- 测试：`tests/test_planning.py`（离线，`python tests/test_planning.py`）覆盖意图兜底、
  嵌套 flatten、确认策略各档位、步骤聚焦 prompt、`task_plan_confirm`/`task_pause` 事件构造器、
  以及 `_run_plan_steps` / `_execute_step` 的"全完成 / 失败→暂停→跳过 / 重试计数"状态机。
- 前端协议对齐 `packages/web/src/types/ws.ts`：`task_plan` / `task_plan_confirm` /
  `task_step`（`stepId,stepIndex,status,detail,result,retryCount`）/ `task_pause` / `task_done`。



## 14. v2 新增：配置项与离线验证

### 14.1 新增配置项（`~/.ai-coding-tool/config.json`，`PUT /api/config` 可写）

| 配置项 | 默认 | 说明 |
|--------|------|------|
| `memoryAutoWriteback` | `false` | 跨会话长期记忆自动回写。开启后仅当用户在对话中显式说「记住…」才写入 `AGENTS.md`。 |
| `nativeTaskPlanning` | `false` | 启用 deepagents 原生任务规划（`TodoListMiddleware` / `write_todos`）。 |
| `ragEnabled` | `true` | RAG 自动检索注入（既有）。 |
| `taskPlanningEnabled` | `true` | 任务规划总开关（既有）。 |
| `contextWindowTurns` | `50` | 上下文窗口（既有）。 |

> 两个新开关默认关闭，保持既有行为不变；确认无误后再开启。

### 14.2 离线验证（无需网络 / 无需 LLM）

```bash
# 统计 / 端点 / 路径防护 / 降级（29 项）
python tests/test_endpoints.py
# 长期记忆解析 / 追加 / 清空备份 / 显式记住回写（21 项）
python tests/test_memory.py
# deepagents 原生规划中间件可挂载（7 项）
python tests/test_engine_middleware.py
# 既有：任务规划状态机、技能集成
python tests/test_planning.py
python tests/test_skills_integration.py
```

全部用例不发起网络请求（`ChatOpenAI` 构造期不校验 key），可放心在本地反复跑。