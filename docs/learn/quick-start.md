# 快速上手：本地把项目跑起来

> 本文给出**在你自己机器上**把 `ai-coding-tool-ts`（Web 版）跑起来的最小步骤，以及配置云端/本地模型的要点。
> 阅读对象：想边读代码边实操的人。前置阅读：[架构总览](/learn/architecture-overview)
>
> ⚠️ 下面的命令都需要**你在自己的终端里执行**；AI 助手不会替你跑 `install` / `build` 这类改本地环境的命令。

---

## 1. 环境要求

| 项目 | 要求 |
|---|---|
| Node.js | ≥ 20（本机已验证可用 pnpm 10.x） |
| 包管理器 | **pnpm**（这是 pnpm monorepo，**必须用 pnpm，不要用 npm**） |
| 模型 | 云端：DeepSeek / 通义 / 智谱 / OpenAI / Kimi 任一的 API Key；或本地：Ollama |
| 系统 | Windows / macOS / Linux 均可（Web 版） |

> 💡 若你之前用 npm 装过依赖报 `EUNSUPPORTEDPROTOCOL`，就是误用了 npm。本项目是 pnpm workspace，依赖间用 `workspace:*` 协议，npm 不认。
> 另外旧淘宝源 `registry.npm.taobao.org` 已停用，建议改 `pnpm config set registry https://registry.npmmirror.com`。

---

## 2. 安装依赖

```bash
cd ai-coding-tool-ts
pnpm install
```

`pnpm install` 会按 `pnpm-workspace.yaml` 把 `packages/core`、`web`、`cli`、`desktop`、`server` 一并装好，并正确解析 `@ai-tool/core` 等 `workspace:*` 内部依赖。

---

## 3. 配置模型（config.json）

配置文件默认在：**`~/.ai-coding-tool/config.json`**（`~` 即用户主目录）。

**方式 A：用云端模型（以 DeepSeek 为例）**

```json
{
  "activeProvider": "deepseek",
  "providers": {
    "deepseek": {
      "apiKey": "sk-你的真实key",
      "baseURL": "https://api.deepseek.com/v1",
      "model": "deepseek-chat"
    }
  }
}
```

**方式 B：用本地模型（Ollama，隐私优先、离线可用）**

```json
{
  "activeProvider": "ollama",
  "providers": {
    "ollama": {
      "baseURL": "http://localhost:11434/v1",
      "apiKey": "ollama",
      "model": "qwen2.5-coder:7b"
    }
  }
}
```

- 本地模型需先装好 Ollama 并 `ollama pull qwen2.5-coder:7b`（模型名按你本地实际拉取的来）。
- `apiKey` 对 Ollama 通常是占位字符串即可，真正走本地 HTTP。
- 不确定配置长啥样，看 `packages/core/src/config/default-config.ts` 里的默认值与字段。

> 🔒 配置里的 `apiKey` 会在落盘时被加密（`config-persistence.ts`），聊天流里的密钥也会被 `filterCredentials()` 脱敏，不会明文出现在 UI。

---

## 4. 启动 Web 版（推荐先看这个）

```bash
pnpm run dev:web
```

这个命令会：

1. 先 `build:core`（编译共享内核，因为 web 依赖 `@ai-tool/core`）；
2. 用 `concurrently` 同时起两个进程：
   - **前端**（Vite）：`http://localhost:1421`
   - **后端**（Express + WebSocket）：`http://localhost:3001`

启动后**浏览器打开 `http://localhost:1421`** 即可使用。

> 数据流回顾：浏览器 `useAgent.ts` → WebSocket → 后端 `agent-service.ts`（guardedRun）→ `AgentLoop`（core）→ 事件流回推前端渲染。详见 [架构总览](/learn/architecture-overview)。

---

## 5. 其他启动方式

| 方式 | 命令 | 说明 |
|---|---|---|
| 命令行版 | `pnpm run dev -w packages/cli` | 纯终端交互，无 UI |
| 仅后端 | `pnpm run dev:web:server`（或 `cd packages/web/server && npx tsx src/index.ts`） | 只起 Express+WS |
| 仅前端 | `cd packages/web && npx vite --port 1421` | 只起 Vite（需后端已在跑） |
| 桌面版（开发） | `pnpm run dev:desktop` | Tauri 桌面壳（最终目标 .exe 的前身） |

---

## 6. 构建与测试

```bash
# 仅构建共享内核
pnpm run build:core

# 构建全部（core + cli + desktop + web）
pnpm run build:all

# 跑 core 的单测（含 RAG e2e 等）
pnpm test
```

> 测试需要模型的情况（如 `rag-e2e.test.ts` 真实调 embedding）要确保 `config.json` 里配了可用的 provider，否则相关用例会跳过/失败。

---

## 7. 常见坑

- **装依赖用 pnpm，不是 npm**：见 §1 说明。
- **`EUNSUPPORTEDPROTOCOL`**：说明用了 npm。删掉 `node_modules` + `package-lock.json`，改用 `pnpm install`。
- **前端白屏 / API 返回 HTML**：通常是 vite 代理端口错乱（旧进程占了 3002 之类）。重启 dev 进程即可。
- **模型不响应**：先确认 `config.json` 的 `activeProvider` 与对应 provider 的 `apiKey`/`baseURL`/`model` 都填对。
- **本地模型没反应**：确认 Ollama 已启动、`ollama list` 能看到模型，且 `baseURL` 指向 `11434`。

---

## 8. 下一步

跑起来后，建议这样学：

1. 在 UI 里发一条「解释这段代码」→ 观察 `AgentEvent` 如何驱动 UI（对照 [Agent 开发实战](/learn/agent-development)）。
2. 发一条「帮我写一个 xxx 接口」→ 看任务规划与步骤确认卡（对照 [任务规划](/learn/task-planning)）。
3. 翻开 `packages/core/src/agent/agent-loop.ts` 的 `run()`，把代码和界面现象对上号。
