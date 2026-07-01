# Web 端工作空间 / 任务拆解 / 文件预览 问题排查与修复设计

Date: 2026-07-01

---

## 一、问题总结

| # | 问题 | 现象 |
|---|------|------|
| P1 | Agent 不知道工作空间 | 智能体回复"我找不到项目的工作空间信息" |
| P2 | 左侧项目文件无操作记录 | 新建会话后不创建 workspace 目录，文件树空白 |
| P3 | 右侧任务不显示拆解结果 | 发送消息后 TaskPanel 始终显示"暂无任务步骤" |
| P4 | 右侧预览不展示文件信息 | FilePreviewPanel 无内容，点击文件树不跳转 |

---

## 二、根本原因分析

### P1+P2：工作空间未在会话创建时自动初始化

**触发链路：**

```
用户打开页面
  → SessionList.vue onMounted
    → useSession.initialize()
      → sessionStore.loadSessions()
      → createSession("默认会话")
        → POST /api/sessions      ← 仅创建会话记录，不创建 workspace
        → projectStore.rootPath 保持为空
          用户发送消息
            → useAgent.sendMessage()
              → config.projectPath = projectStore.rootPath || ""  ← 空字符串
                → 后端 runAgent() 收到空 projectPath
                  → AgentLoop 默认使用 process.cwd()
                  → 但系统提示词未告知 Agent 工作空间路径
```

**根因：**
1. `POST /api/sessions` 只创建会话记录（SQLite），不初始化 workspace 目录
2. 前端 `sessionStore.createSession` 不调用 `/api/project/init` 创建 workspace
3. `sessionStore.switchSession` 虽然调用了 `projectStore.loadProjectInfo`，但因为 workspace 从未创建，返回空
4. AgentLoop 的 `buildSystemPrompt()` 不包含 workspacePath，Agent 不知道自己在哪个目录

### P3：任务拆解 race condition

**触发链路：**

```
useAgent.sendMessage():
  1. currentWS = createChatWS(sessionId)     ← new WebSocket(wsUrl) 异步连接
  2. currentWS.onEvent(...)                   ← 注册事件处理器
  3. await fetch("/api/chat/send", ...)       ← HTTP POST 触发 runAgent

后端 runAgent():
  1. IntentAnalyzer.analyze(message)          ← 调用 LLM 分析意图
  2. TaskPlanner.plan(intent)                ← 调用 LLM 生成步骤
  3. this.emit("agentEvent", { type: "task_plan" })  ← 同步 emit
  4. for await (const event of agent.run(...))   ← 然后才进入 Agent Loop

前端 useAgent.onEvent():
  case "task_plan": taskStore.setSteps(...)   ← 需要 WS 已连接！
```

**根因：**
1. `createChatWS` 创建 `new WebSocket()` 是**异步连接**的
2. 后端 `runAgent` 在开始时**同步 emit** `task_plan` 事件
3. 如果 WebSocket 尚未完成握手，`task_plan` 事件会丢失
4. TaskPanel 只渲染 taskStore 不为空时（`v-if="taskStore.steps.length > 0"`）
5. 即使事件到达，`IntentAnalyzer` / `TaskPlanner` 如果 LLM 调用失败也静默吞异常

### P4：文件预览面板无内容

**根因：**
1. 工作空间未创建 → 无文件树 → 无文件可预览（与 P1 同源）
2. `file_changed` 事件中检查的工具名包含 `"create_file"`，但实际工具名是 `"write_file"`（`create_file` 不存在于注册工具中）
3. FileTree 点击文件 → `projectStore.selectFile(path)` → App.vue watch 触发 → 切到预览 Tab，但文件内容为空（workspace 无文件）

---

## 三、修复方案

### Fix 1: 会话创建时自动初始化工作空间

**后端 `routes/session.ts`：**
- `POST /api/sessions` 创建会话后，自动在 `/tmp/workspace-{sessionId}` 创建目录
- 将 workspace 信息存入 `workspaceMap`（project.ts 中的 Map）
- 返回的 session meta 中包含 `projectPath` 字段

**前端 `composables/useAgent.ts`：**
- `ensureSessionId` 创建会话后，如果 `projectStore.rootPath` 为空，自动调用 `/api/project/init` 初始化 workspace

### Fix 2: Agent 系统提示词包含工作空间路径

**core 包 `default-config.ts`：**
- `buildSystemPrompt()` 新增参数 `workspacePath?: string`
- 在提示词中加入 "当前工作目录: /tmp/workspace-xxx"

### Fix 3: 等待 WebSocket 连接后再发送 HTTP 请求

**前端 `composables/useAgent.ts`：**
- `sendMessage` 中，等待 WebSocket `connected` 事件后再调用 `fetch("/api/chat/send")`
- 用 Promise + resolve 模式：`case "connected": wsReadyResolve()`

### Fix 4: 修复 file_changed 工具名列表

**后端 `services/agent-service.ts`：**
- 移除不存在的 `"create_file"`，工具名列表改为：
  ```
  ["write_file", "write_files", "apply_patch", "edit_file"]
  ```

---

## 四、受影响文件

| # | 文件 | 变更 |
|---|------|------|
| 1 | `packages/core/src/config/default-config.ts` | `buildSystemPrompt` 增加 `workspacePath` 参数 |
| 2 | `packages/core/src/agent/agent-loop.ts` | 调用 `buildSystemPrompt` 时传入 `this.workspacePath` |
| 3 | `packages/web/server/src/routes/session.ts` | `POST /api/sessions` 自动创建 workspace 目录并注册 |
| 4 | `packages/web/server/src/services/agent-service.ts` | 修复 `file_changed` 工具名；默认 projectPath 修正 |
| 5 | `packages/web/src/composables/useAgent.ts` | 等待 WS connected + 自动 init workspace |
| 6 | `packages/web/src/api/chat.ts` | `createChatWS` 返回 Promise-based ready |

---

## 五、变更清单

### 5.1 default-config.ts

```
buildSystemPrompt(rules, model, workspacePath?)
  → 追加段落: `\n\n当前工作目录: ${workspacePath}\n在此目录内进行所有文件操作。`
```

### 5.2 agent-loop.ts

```
this.messages.push({ role: 'system', 
  content: buildSystemPrompt(rules, this.model, this.workspacePath) 
});
```

### 5.3 session.ts (server routes)

```
POST /api/sessions:
  1. 创建 session 记录
  2. 若未提供 projectPath，生成默认: /tmp/workspace-{id}
  3. 创建目录并写入 workspaceMap
  4. 返回 { ...meta, projectPath: path }
```

### 5.4 agent-service.ts

```
1. projectPath 默认值从 "/workspace" → process.cwd()
2. file_changed 工具名: 移除 "create_file"
```

### 5.5 useAgent.ts

```
sendMessage():
  1. 创建 WS，设置 onEvent handler（含 connected 处理）
  2. 使用 Promise 等待 "connected" 事件
  3. 收到 connected 后再 fetch("/api/chat/send")

ensureSessionId():
  1. 创建会话后，若 projectStore.rootPath 为空
  2. 调用 POST /api/project/init 初始化 workspace
```

### 5.6 chat.ts (api)

```
createChatWS:
  新增 wsReady: Promise<void>
  onEvent handler 中处理 "connected" → resolve wsReady
```
