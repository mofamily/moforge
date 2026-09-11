# deepagent 后端（Python）：用 deepagents 驱动现有前端

> 适用读者：已读过 [学习文档 · 任务规划](/learn/task-planning) 与 [架构总览](/learn/architecture-overview) 的开发者。
> 本文讲清 **`ai-coding-tool-deepagent`（Python 后端）** 是什么、为什么存在、它与 TS / Java 双栈的关系，以及如何复用**零改动的现有 Vue 前端**。

---

## 1. 它是什么

`ai-coding-tool-deepagent` 是一个用 **Python + LangChain `deepagents`** 实现的 Agent 后端：

- 监听与现有前端**完全兼容的 API**：`/api/**`（REST）+ `/ws/chat`（WebSocket）。
- 用 `deepagents.create_deep_agent` 组装「模型 + 工具 + 系统提示 + 技能 + 长期记忆」。
- 把 deepagents 的流式事件**映射成前端 `ws.ts` 约定的事件协议**，使前端**零改动**即可连接。

一句话：**和 TS core / Java 是同一套 Agent 能力、同一个前端，只是换了一门语言（Python）和一套引擎（deepagents）来落地。**

### 三栈对照

| 栈 | 目录 | 引擎 | 定位 |
|---|---|---|---|
| TS | `ai-coding-tool-ts` | 自研 ReAct 循环（`agent-loop.ts`） | 架构验证 + Web 形态（中间态） |
| Java | `ai-coding-tool-java` | 自研 ReAct 循环 | 桌面安装包（终极目标） |
| **Python** | **`ai-coding-tool-deepagent`** | **`deepagents` 库** | **快速验证 deepagents 后端能否驱动同一前端** |

> 🧭 双栈/三栈策略不变：TS 先跑通验证架构，Java 同步实现，Python 用 `deepagents` 第三方引擎验证「换引擎不换前端」的可行性。

---

## 2. 为什么再加一个 Python 后端

1. **验证 deepagents 作为 Agent 引擎的可行性**：`deepagents` 自带工具调用 / 子图 / 技能 / 记忆，能省掉大量自研循环代码。
2. **复用现有前端，不重复造轮子**：前端 `ws.ts` / `task.ts` / `useAgent.ts` 的契约是权威约束，Python 端**严格对齐**，避免又写一套 UI。
3. **能力对齐**：多模态、上下文窗口、RAG、Skills、任务规划全部在 Python 端落地，与 TS core 设计一一对应。

---

## 3. 模块总览

```text
ai-coding-tool-deepagent/
├─ app/
│  ├─ main.py            FastAPI 入口（装配 REST + WS）
│  ├─ config.py          全局配置（provider / 开关 / 上下文窗口）
│  ├─ models.py          数据模型 + WS 事件构造器（对齐 ws.ts）
│  ├─ auth.py            可选 HTTP/WS 鉴权
│  ├─ agent/
│  │  ├─ engine.py       build_agent：用 deepagents 组装 agent
│  │  ├─ tools.py        文件/目录/grep/shell 工具 + HITL 门
│  │  ├─ planning.py     意图分析 + 计划生成 + 确认策略 + 步骤 prompt
│  │  ├─ context.py      上下文窗口（最近 N 轮原样 + 超窗压缩）
│  │  ├─ rag.py          zvec 本地向量检索（RAG）
│  │  └─ runner.py       在线程里跑 deepagents，映射事件到 WS
│  ├─ session/manager.py 内存会话 + 事件总线 + 中断/信任 + workspace 持久化
│  ├─ ws/chat_ws.py      WebSocket 端点（对齐 ws.ts）
│  ├─ routes/            REST 子路由（chat/config/workspaces/project/...）
│  └─ util/              path 穿越防护 + 文件系统辅助
└─ tests/                离线测试（规划 / 技能集成）
```

> 全部源码均有中文注释，关键结论附 `文件:行号`。完整 API 与契约见 [架构与前端契约](./架构与前端契约)。

---

## 4. 运行一句话

```bash
cd ai-coding-tool-deepagent
python -m venv .venv && .venv/Scripts/activate   # Windows
pip install -r requirements.txt                   # 依赖由用户本地安装
uvicorn app.main:app --host 127.0.0.1 --port 3001
```

> ⚠️ 依赖安装（`pip install`）由用户本地完成，AI 不在沙箱内替你跑 install。详见 [运行与部署](./运行与部署)。

---

## 5. 本目录其他文档

- [架构与前端契约](./架构与前端契约) —— WS 事件协议、HITL 门、前端字段对照
- [任务规划实现](./任务规划实现) —— 意图分析→计划→确认门→逐步执行→重试（本次新增重点）
- [运行与部署](./运行与部署) —— 启动、配置、依赖、常见坑
