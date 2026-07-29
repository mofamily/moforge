# 会话记忆：让 Agent「记得你聊过什么、你是谁」

> 适用读者：有 Java / Web 背景、想看懂「Agent 的会话记忆是怎么做的」的开发者。
> 前置阅读：[learning-guide](/learn/learning-guide)（建立 Agent 直觉） + [agent-development](/learn/agent-development)（看懂 Agent Loop 与 HITL） + [rag](/learn/rag)（先理解向量检索底层）。
> 本文聚焦 `packages/core/src/context/` 与 `agent-loop.ts` 里那套「话题线程 + 历史召回 + 会话索引入库」的记忆机制（feature #29）。

---

## 1. 为什么需要「会话记忆」

裸 Agent 的对话历史就是一条不断增长的 `messages` 数组。问题是：

1. **上下文窗口有限**（本项目默认 8192 token，`agent-loop.ts:58`）：聊到第 50 轮，最早的对话早被 `trimMessages()` 裁掉了，Agent 就「忘了开头说啥」。
2. **话题会跳**：用户可能从「登录 bug」突然切到「部署脚本」，再切回「登录 bug」。朴素地把最近 N 轮塞进 prompt，会混入大量无关内容。
3. **跨会话失忆**：关掉重开，连「你是谁、你偏好啥」都不记得。

本项目的会话记忆用**五个组件**协同解决，本质是把「记忆」分层：

- **短期**：最近若干轮原样保留（recent）；
- **话题层**：当前在聊哪个话题、摘要是啥、关键事实有哪些（topic）；
- **长期召回**：用向量从 RAG 里找回「语义相关但已被裁掉的历史轮次」（memory）；
- **跨会话层**：用户画像、过往任务，沉淀进共享向量集（见 rag.md §6）。

---

## 2. 五个记忆组件的职责

| 组件 | 文件 | 一句话职责 |
|------|------|------------|
| `TopicDetector` | `context/topic-detector.ts` | 判断新消息归属哪个话题，还是开新话题（余弦相似度三分支） |
| `ThreadManager` | `context/thread-manager.ts` | 维护「话题线程」：轮次归属、关键事实、摘要、归档 |
| `MemoryRetriever` | `context/memory-retriever.ts` | 从 RAG 向量库召回「相关历史轮次」，并做相关性+时间重排 |
| `ContextComposer` | `context/context-composer.ts` | 把 system / topic / memory / recent / current 拼成最终发给模型的消息序列 |
| `PostProcessor` | `context/post-processor.ts` | 每轮结束后：把对话写入 RAG + 话题满阈值触发 LLM 摘要 |

它们的关系：

```text
  用户新消息
      │
      ▼
  TopicDetector.detect() ──► 归入/新建 Thread（ThreadManager 记归属）
      │
      ▼
  ContextComposer.compose()
      ├─ buildTopicSection()  ← ThreadManager（当前话题摘要+关键事实）
      ├─ buildMemorySection() ← MemoryRetriever ← RagService.searchConversation()
      ├─ buildRecentSection() ← 最近 shortTermTurns 轮
      └─ currentSection = 当前消息
      │
      ▼
  组装后的 messages[] ──► 发给 LLM
      │
      ▼（一轮完成后）
  PostProcessor.process()
      ├─ ragService.indexConversation()  ← 对话写入 RAG（供未来召回）
      └─ ThreadManager.shouldSummarize(6) → LLM 生成话题摘要
```

> 💡 一句话记住：TopicDetector 管「聊的是哪件事」，ThreadManager 管「这件事的笔记」，MemoryRetriever 管「翻出以前相关的记录」，ContextComposer 管「把这些拼成一封信给模型」，PostProcessor 管「聊完把笔记存档」。

---

## 3. 话题线程记忆：TopicDetector + ThreadManager

### 3.1 TopicDetector：消息归哪个话题？

`TopicDetector.detect()`（`topic-detector.ts:44-98`）把新消息和**活跃话题的摘要**做余弦相似度比较，三分支决策：

| 情况 | 条件 | 行为 |
|------|------|------|
| 高相似 → 归入 | `sim >= match`(默认 0.7) | 归入最相似话题 `threadId` |
| 低相似 → 新话题 | `sim < new`(默认 0.4) | `isNewThread = true` |
| 中间地带 | 0.4 ≤ sim < 0.7 | 回退到「最近活跃话题」 |

```ts
// topic-detector.ts:80-97（逻辑提炼）
if (bestSimilarity >= this.similarityThreshold)       // 0.7
  return { threadId: bestThreadId, isNewThread: false, confidence: bestSimilarity };
if (bestSimilarity < this.newTopicThreshold && threads.length > 0) // 0.4
  return { isNewThread: true, confidence: 1 - bestSimilarity };
// 中间：回退最近活跃话题
const mostRecent = threads.filter(t => t.status === "active")
  .sort((a, b) => b.updatedAt - a.updatedAt)[0];
return { threadId: mostRecent?.id, isNewThread: false, confidence: bestSimilarity };
```

为省 embedding 开销，话题摘要向量用 `summaryEmbeddings` Map 缓存（`topic-detector.ts:21,64-69`），不重复算。`generateName()`（`topic-detector.ts:109-121`）用 LLM 给新话题起 ≤10 字中文名，失败回退「新话题」。

### 3.2 ThreadManager：话题的「笔记本」

每个 `ConversationThread` 聚合：`turnIds`（哪些轮属于它）、`keyFacts`（关键事实）、`summary`（摘要）、`status`（`active`/`archived`）。`ThreadManager` 是纯内存 Map（`thread-manager.ts:10-15`），主要方法：

- `createThread()`：新建话题，自动 `crypto.randomUUID()` 作 id；
- `addTurnToThread()`：把某轮归到某话题，并更新 `turnToThread` 反向索引（`thread-manager.ts:73-81`）——这样 `getThreadForTurn()` 能按轮次反查它属于哪个话题；
- `updateThreadSummary()` / `addKeyFact()` / `getKeyFactsForThread()`：维护摘要与关键事实；
- `shouldSummarize(sessionId, threadId, threshold)`：轮次数 ≥ threshold 时返回 true（`thread-manager.ts:158-161`），是触发摘要的闸门；
- `archiveThread()`：话题结束归档，不再参与活跃聚合。

> 💡 一句话记住：为什么 Agent「记得之前聊过什么」？因为每个话题都有一本笔记（thread），新消息先用 TopicDetector 判断「这是续聊还是新聊」，再记到对应笔记里；下次召回时，笔记摘要+关键事实被直接拼进上下文。

> ⚠️ 易错点：ThreadManager 是**内存态**，本会话进程内有效；真正跨进程/跨会话的记忆靠 PostProcessor 写入 RAG（§5）。两者互补：ThreadManager 快（内存），RAG 持久（磁盘向量库）。

---

## 4. 上下文组装：ContextComposer.compose()

`compose()`（`context-composer.ts:62-141`）是「最终拼信」的地方。**严格顺序**如下（注释直写：`[system] → [topic] → [memory] → [recent] → [current]`）：

```text
[system]      系统提示（含跨会话用户画像，见 §6）
   ↓
[topic]       当前话题摘要 + 已确定关键事实 + 至多 2 个相关话题摘要
   ↓
[memory]      向量召回的相关历史轮次（MemoryRetriever，标 [历史参考，轮次 N]）
   ↓
[recent]      最近 shortTermTurns*2 条原始对话（短期上下文）
   ↓
[current]     当前用户消息
```

`buildTopicSection()`（`context-composer.ts:150-178`）从 ThreadManager 取当前线程摘要与 `getKeyFactsForThread()`，并附上至多 2 个其它活跃话题摘要（控制体积）。

`buildMemorySection()`（`context-composer.ts:189-210`）调 `MemoryRetriever.retrieve()`，把召回轮次映射成 `[历史参考，轮次 ${turnId}] ...` 的消息：

```ts
// context-composer.ts:202-209（截取）
messages: turns.map((t) => ({
  role: "user",
  content: `[历史参考，轮次 ${t.turnId}] ${t.summary.slice(0, 800)}`,
})),
```

`buildRecentSection()`（`context-composer.ts:218-223`）取最近 `shortTermTurns * 2` 条（每轮 = user + assistant 两条），这是没被裁掉的「短期记忆」。

**预算护栏**（`context-composer.ts:122-128`）：若总 token 超过 `maxContextTokens * 0.9`（默认 8192×0.9），把整段 memory 压缩成**一条摘要占位**，优先保住当前对话：

```ts
// context-composer.ts:123-128（截取）
if (totalTokens > this.config.maxContextTokens * 0.9 && memory.messages.length > 0) {
  assembled.splice(assembled.indexOf(memory.messages[0]), memory.messages.length,
    { role: "user", content: `[历史参考，共 ${memory.messages.length} 轮相关对话，因空间限制已摘要]` });
}
```

### 4.1 MemoryRetriever：历史轮次的向量召回

`MemoryRetriever.retrieve()`（`memory-retriever.ts:42-79`）是 memory 段的来源：

1. 调 `ragService.searchConversation(sessionId, query, maxRetrieve)`（默认候选 5）；
2. 排除 `recentTurnIds`（近期轮次不重复注入）；
3. `rankResults()` 重排：**综合分 = 相似度×0.6 + 时间新鲜度×0.2 + 基础分 0.2**（`memory-retriever.ts:90-103`）——越近的对话略微加权；
4. 只取前 `maxInject`（默认 3）条真正注入。

> 💡 类比：ContextComposer 像「写周报」——先把公司背景（system）、当前项目简介（topic）、以前相关项目的经验（memory）、最近几天的聊天（recent）、本次需求（current）按顺序排好，再发给模型。

---

## 5. 对话索引入 RAG：PostProcessor

`PostProcessor.process()`（`post-processor.ts:36-102`）在**每轮对话结束后**做两件事：

1. **写入 RAG**：`threadManager.addTurnToThread()` 记归属，再把本轮 user + assistant（**截断前 2000 字**）作为 `ConversationTurn[]` 调 `ragService.indexConversation()`（`post-processor.ts:48-66`）。这样未来会话能通过 `searchConversation()` 召回。
2. **触发摘要**：话题累计 **6 轮**后（`shouldSummarize(sessionId, threadId, 6)`，`post-processor.ts:69`），调 LLM 用 `buildTopicSummaryPrompt` 生成摘要，写入 ThreadManager（`post-processor.ts:72-99`）。摘要让长话题不无限膨胀——下次召回直接用摘要而非逐轮全文。

```ts
// post-processor.ts:50-66（截取）
if (!options?.skipIndexing) {
  this.ragService.indexConversation(sessionId, [
    { turnId, role: "user", content: userMessage, timestamp: Date.now() - 1 },
    { turnId, role: "assistant", content: assistantMessage.slice(0, 2000), timestamp: Date.now() },
  ]).catch(() => {}); // best-effort，失败不阻断
}
```

> ⚠️ 易错点：索引是 **fire-and-forget**（`.catch(() => {})`），失败静默。所以 RAG 里少一条历史**不影响本轮对话**，只是未来召回可能漏一点。

---

## 6. 与 AgentLoop 的集成点

`agent-loop.ts` 在几个关键节点调用上面这套记忆机制（注意 rag.md §6.5 已讲过 `injectRetrievalContext`）：

| 集成点 | 位置 | 作用 |
|--------|------|------|
| `contextComposer.compose()` | `run()` 首轮（`agent-loop.ts:519-535`） | 用分层记忆组装上下文，并 `yield context_info` 事件（含 `turnsRetrieved` / `topicReferenced`） |
| `indexTurnMemory()` | 纯文本回复完成时（`agent-loop.ts:644,930-952`） | 把本轮 user+assistant 双写进 `sessions_<id>` 集合（截断 2000 字） |
| `postProcessor.process()` | 同上（`agent-loop.ts:646-663`） | 后台做摘要/压缩，不阻塞主流程 |
| `recordUserProfile()` | 工具/步骤中断响应时（`agent-loop.ts:1227,1525`） | 把用户「拒绝/选择/补充」沉淀为跨会话画像 `interrupt_feedback` |
| `digestProfile()` | `run()` done 时 `void` 调用（`agent-loop.ts:667,1335-1394`） | 后台从本轮对话提炼 `preference` 画像，带 30s 频率限制 + 0.9 相似度去重 |
| `mainAgent.queryUserProfile()` | `run()` 首轮、仅一次（`agent-loop.ts:497-512`） | 把跨会话画像注入 **system prompt**（不被裁剪、不重复注入，靠 `profileInjected` 标志位） |

`indexTurnMemory()` 的写法（`agent-loop.ts:930-952`）与 PostProcessor 同源——都是把 user+assistant 一轮双写进 `indexConversation`：

```ts
// agent-loop.ts:934-948（截取）
const turns: ConversationTurn[] = [
  { turnId: this.state.turns, role: "user", content: this.lastUserMessage, timestamp: now - 1 },
  { turnId: this.state.turns, role: "assistant", content: assistantContent.slice(0, 2000), timestamp: now },
];
await this.ragService.indexConversation(this.sessionId, turns);
```

`digestProfile()` 有个精巧细节（`agent-loop.ts:1345-1357`）：提炼偏好前会**剔除** `injectRetrievalContext` 注入的合成检索消息（`[Previous conversation context]` / `[User profile` / `[Related past tasks]`），避免把「召回噪声」误当成用户偏好写进画像。

---

## 7. MainAgent 单例与 user_profile 向量集

`MainAgent` 是一个全局单例（`agent-loop.ts:50` 导入 `mainAgent`）。它在 `ensureInitialized()` 时通过 `mainAgent.setRagService(this.ragService)` 持有同一份 RagService（`agent-loop.ts:300-304`），从而能跨 AgentLoop 实例调用：

- `mainAgent.queryUserProfile(text, k)`：搜跨会话画像（§6 首轮注入 system prompt 用它）；
- `mainAgent.recordUserBehavior(kind, text, sessionId)`：`digestProfile()` 提炼出的偏好经它写回 `user_profile` 集合。

也就是说：**`user_profile` 向量集是「越用越懂用户」的底座**，写入方有 `recordUserProfile` / `digestProfile` / `MainAgent.recordUserBehavior`，读取方有 `run()` 首轮注入与 `injectRetrievalContext` 兜底（rag.md §6.3）。`MainAgent` 只是把这层读写收敛到一个单例上，避免每个 AgentLoop 各自持有 RagService 造成状态分散。

> 💡 一句话记住：ThreadManager 是「本次聊天的便签」，user_profile 向量集是「长期用户档案」，MainAgent 是管这份档案的档案员。

> 📌 关于 `MainAgent` 与用户画像的完整设计（画像来源分类、导入导出、持久记忆面板），详见其它文档（rag.md §6.3 已覆盖检索/写入 API）；本文只点到集成关系。

---

## 8. 关键源码地图

- `packages/core/src/context/topic-detector.ts` —— `TopicDetector.detect`（三分支决策）/ `generateName` / `cosineSimilarity` / 摘要向量缓存
- `packages/core/src/context/thread-manager.ts` —— `ThreadManager`：`createThread` / `addTurnToThread` / `getThreadForTurn` / `updateThreadSummary` / `addKeyFact` / `getKeyFactsForThread` / `shouldSummarize` / `archiveThread`
- `packages/core/src/context/memory-retriever.ts` —— `MemoryRetriever.retrieve` / `rankResults`（相似度 0.6 + 时间 0.2 + 基础 0.2）
- `packages/core/src/context/context-composer.ts` —— `ContextComposer.compose`（[system]→[topic]→[memory]→[recent]→[current]）/ `buildTopicSection` / `buildMemorySection` / `buildRecentSection` / 90% 预算压缩
- `packages/core/src/context/post-processor.ts` —— `PostProcessor.process`：对话写 RAG（截断 2000 字）+ 6 轮触发 LLM 摘要
- `packages/core/src/agent/agent-loop.ts` —— `injectRetrievalContext` / `indexTurnMemory` / `recordUserProfile` / `digestProfile` / `mainAgent` 注入点（§6）
- `packages/core/src/rag/rag-service.ts` —— `indexConversation` / `searchConversation` / `indexUserProfile` / `searchUserProfile`（底层，见 rag.md）
