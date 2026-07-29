# RAG：让 Agent 拥有「项目记忆」与「跨会话记忆」

> 适用读者：有 Java / Web 背景、想看懂「Agent 怎么实现检索增强（RAG）」的开发者。
> 前置阅读：[learning-guide](/learn/learning-guide)（建立 Agent / ReAct 直觉） + [agent-development](/learn/agent-development)（看懂 Agent Loop 与 HITL）。
> 本文只讲**本项目真实的 RAG 实现**（位于 `packages/core/src/rag/`），不重复通用 RAG 科普。

---

## 1. 为什么 Agent 需要 RAG

一个裸 LLM 有两个硬伤，恰好是编程助手最怕的：

1. **上下文窗口有限**：你让 Agent「读整个仓库再改 bug」，但模型一次只能看几万 token，装不下几百个文件。
2. **跨会话失忆**：关掉对话框再开，Agent 既不记得你的项目长什么样，也不记得你上次聊过什么、你的编码偏好是什么。

RAG（Retrieval-Augmented Generation，检索增强生成）就是解法：

- 把**代码/对话/用户画像**事先切成小块、转成向量，存进**向量库**；
- 用户提问时，把问题也转成向量，在库里找「语义最相近」的若干块；
- 把这些块拼成一条「合成消息」塞进发给 LLM 的上下文，LLM 于是「临时看到了」相关代码/历史。

> 💡 一句话记住：RAG = 提问前，先去向量库里「翻出相关的资料」贴在 prompt 里——**模型自己记不住的，让数据库替它记**。

本项目的 RAG 分两大类数据：

- **代码索引**：`indexDirectory` 扫项目文件 → 切块 → 向量化 → 写入 `code` 集合。供 `search()` 语义搜代码。
- **长期记忆**：对话历史、跨会话用户画像、过往任务步骤，分别写入 `sessions_*` / `user_profile` / `task_steps` 集合。供 `searchConversation` / `searchUserProfile` / `searchTaskSteps` 召回。

---

## 2. 整体数据流（写入 ↔ 读取）

```text
                 ┌─────────────────── 写入路径（离线/后台）───────────────────┐
                 │                                                            │
  项目文件 .ts/.java/...                                                      │
        │ chunkFile() 切块（行/语义边界 + 重叠）                              │
        ▼                                                                     │
  chunks[] ──embed()──► 向量 ──CollectionManager.insert("code")──► zvec 磁盘 │
                                                                             │
  对话轮次 / 用户画像 / 任务步骤                                               │
        └──indexConversation / indexUserProfile / indexTaskStep──► 各自集合    │
                 └───────────────────────────────────────────────────────────┘

                 ┌─────────────────── 读取路径（每次提问时）─────────────────┐
                 │                                                            │
  用户提问 "怎么改登录逻辑？"                                                 │
        │ embed(query) 转成同一向量空间                                       │
        ▼                                                                     │
  CollectionManager.query(topK) 余弦召回 ──► 相关块/记忆                      │
        │                                                                     │
        └──search() / searchConversation() / ... ──► 拼合成合成消息           │
              │                                                               │
              ▼                                                               │
  injectRetrievalContext() / ContextComposer ──► 注入 AgentLoop 的 messages   │
                 └───────────────────────────────────────────────────────────┘
```

> ⚠️ 易错点：读和写**用同一个 embedding 模型**。代码里 `dimension` 必须一致（智谱 2048 / OpenAI 1536），否则查询向量和库里向量维度不同，检索直接失败或结果全错。

---

## 3. 切块策略（chunker.ts）

文件不是随便切的。`chunkFile()` 的设计目标是：**尽量在「自然边界」切断，避免把一个函数/类从中间劈开**。

关键参数（见 `chunker.ts:9-11`）：

| 常量 | 默认值 | 含义 |
|------|--------|------|
| `DEFAULT_CHUNK_SIZE` | 1000 行 | 每块最大行数 |
| `DEFAULT_CHUNK_OVERLAP` | 100 行 | 相邻块的重叠行数 |
| `DEFAULT_MAX_FILE_SIZE`（在 rag-service 里） | 200 KB | 单文件索引上限，超出跳过 |

切块主循环逻辑（`chunker.ts:84-130`）：

1. 按 `chunkSize` 切出一块 `[start, end)`；
2. **如果这个块不是文件末尾**，从 `end` 往回回溯到「块的一半位置」，找第一个自然边界：空行、`//`、`/*`、`*`、`#`、`}`（`chunker.ts:97-112`）；命中就把 `end` 前移到该边界——这样函数/类多半被完整留在同一块里；
3. 下一块从 `end - overlap` 开始，故意重叠 100 行，避免「关键行恰好卡在边界上被切没了」导致召回不全；
4. 防死循环保护：若重叠过大导致新起点没越过上一块起点，强制推进到 `end`（`chunker.ts:123-126`）。

`Chunk` 结构带 `startLine` / `endLine`（1-based），后面检索回来能直接告诉用户「这块在第 12~45 行」：

```ts
// chunker.ts:49-56
export interface Chunk {
  content: string;   // 分块文本
  startLine: number; // 起始行（1-based）
  endLine: number;   // 结束行（1-based，含）
}
```

**可索引扩展名**：`CODE_EXTENSIONS`（`chunker.ts:14-47`）覆盖 `.ts/.tsx/.js/.java/.go/.py/.rs/.vue/.sql/.md/...` 等 30+ 种；`isIndexableFile()` 只看扩展名决定是否纳入索引。

**token 估算**：`estimateTokens(text) = ceil(text.length / 4)`（`chunker.ts:138-140`）——这是粗估（~4 字符 1 token），用于成本/预算判断，不用于切块。

> 💡 类比：切块像「把一本厚书按章节自然分页做索引卡片」，重叠 100 行就像「每页末尾多印几行上一页的内容」，防止一句话被裁断导致查不到。

---

## 4. Embedding：文本转向量（embedding-provider.ts）

`EmbeddingProvider` 接口极简（`embedding-provider.ts:8-15`）：

```ts
// embedding-provider.ts:8-15
export interface EmbeddingProvider {
  embed(texts: string[]): Promise<number[][]>; // 一批文本 → 等长向量数组
  readonly dimension: number;                    // 向量维度（如 1536 / 2048）
  readonly model: string;                        // 模型名
}
```

本项目只实现了 `OpenAIEmbeddingProvider`（兼容 OpenAI embeddings API）。它通过 `providerName` 区分厂商（`embedding-provider.ts:28-36`）：

- **智谱（zhipu）**：命中专属 endpoint，`path: /embeddings`、`defaultModel: embedding-3`、`dimension: 2048`，并显式传 `dimensions` 参数；
- **其它厂商/默认**：回退到标准 `/v1/embeddings`，默认 `text-embedding-3-small`、`dimension: 1536`。

```ts
// embedding-provider.ts:88-103（截取）
async embed(texts: string[]): Promise<number[][]> {
  const url = this.endpoint
    ? `${this.baseURL}${this.endpoint.path}`          // 厂商专属
    : `${this.baseURL}/v1/embeddings`;                // 标准 OpenAI
  const res = await fetch(url, { /* Bearer token */ });
  if (!res.ok) throw new Error(`Embedding API error ${res.status}: ...`);
  const data = await res.json();
  return data.data.map((item) => item.embedding);
}
```

> ⚠️ 关于「本地模型回退」：源码注释明确写明——**当前实现无本地模型回退**，网络/鉴权失败会直接抛错交由上层（RAG 检索处）以 best-effort 降级处理（返回空结果、不阻断主流程）。如果你预期离线可用，需要自行扩展 `EmbeddingProvider` 接一个本地向量模型（如 Ollama / transformers.js），本项目当前并未提供。

> 💡 一句话记住：embedding 是「把文字变成一串数字」，语义越近的数字串越「挨得近」；同一句话用 A 模型向量化、用 B 模型库去查，等于拿中文去翻英文词典——维度/空间不同，查不到。

---

## 5. 向量集合管理（collection-manager.ts）

底层用 `@zvec/zvec`（本地向量库，HNSW 索引 + 余弦距离）。`CollectionManager` 封装了集合的**创建/插入/查询/删除**，并用内存 `Map` 缓存已打开的集合句柄。

**集合 schema**：每个集合除向量字段 `embedding` 外，还带若干**标量字段**（用于过滤/回显）。四种集合的字段定义（`collection-manager.ts:38-74`）：

| 集合名 | 标量字段 | 用途 |
|--------|----------|------|
| `code` | `filePath` / `startLine` / `endLine` | 代码位置定位 |
| `sessions_<sessionId>` | `sessionId` / `turnId` / `role` / `timestamp` / `content` | 单会话对话历史（按会话隔离） |
| `user_profile` | `kind` / `sessionId` / `timestamp` / `content` | 跨会话用户画像（共享） |
| `task_steps` | `planId` / `stepId` / `sessionId` / `status` / `content` | 过往任务步骤（共享） |

`getOrCreate()`（`collection-manager.ts:108-143`）按 schema 建集合，默认 `ZVecMetricType.COSINE` + `ZVecIndexType.HNSW`：

```ts
// collection-manager.ts:126-142（截取）
const schema = new ZVecCollectionSchema({
  name,
  vectors: { name: "embedding", dataType: VECTOR_FP32, dimension, indexParams: { metricType, indexType: HNSW } },
  fields: fieldSchemas,
});
const collection = ZVecCreateAndOpen(dirPath, schema);
this.collections.set(name, collection); // 缓存句柄
```

`query()`（`collection-manager.ts:178-208`）在 `embedding` 字段上做 `topk` 余弦召回，返回 `{ id, score, vectors, fields }`。

> 💡 一句话记住：`code` 是「公共图书馆按书分类上架」；`sessions_<sessionId>` 是「每个会话一个独立抽屉」；`user_profile` / `task_steps` 是「全用户共享的两本总台账」。

---

## 6. 分面检索（rag-service.ts，重点）

`RagService` 暴露了**四种语义检索方法**，分别面向不同「面（facet）」的数据。理解它们的区别，就理解了本项目的记忆设计：

| 方法 | 检索集合 | 隔离性 | topK 默认 | 召回什么 | 典型调用点 |
|------|----------|--------|-----------|----------|------------|
| `search(query)` | `code` | 全项目共享 | 10 | 相关代码块（带文件路径/行号） | 用户主动搜代码 / 工具 |
| `searchConversation(sessionId, query)` | `sessions_<sessionId>` | 按会话隔离 | 5 | 本会话历史轮次 | `injectRetrievalContext` / `MemoryRetriever` |
| `searchUserProfile(query)` | `user_profile` | 跨会话共享 | 3 | 用户偏好/习惯/中断反馈 | `run()` 首轮注入 system prompt |
| `searchTaskSteps(query)` | `task_steps` | 跨会话共享 | 3 | 用户做过的任务步骤 | `injectRetrievalContext` |

### 6.1 search(code) —— 语义搜代码

```ts
// rag-service.ts:205-233（截取）
async search(query: string, topK = 10, options = {}): Promise<SearchResult[]> {
  const [queryVec] = await this.embeddingProvider.embed([query]); // 问题也转向量
  const results = await this.cm.query("code", queryVec, topK * 2);  // 先扩召回再过滤
  return results
    .filter((r) => r.score >= (options.minScore ?? MIN_SCORE))      // MIN_SCORE = 0.3
    .filter((r) => /* 按 fileTypes 过滤 */)
    .slice(0, topK)
    .map((r) => ({ filePath, startLine, endLine, content: "", score: r.score }));
}
```

注意 `search()` 返回的 `content` 是**空字符串**（`rag-service.ts:230`）——块正文要从磁盘按需读（用 `filePath` + 行号范围）。这样向量库只存「指针 + 向量」，省空间。

### 6.2 searchConversation —— 本会话聊过什么

会话集合名带 `sessionId` 前缀：`sessions_${sessionId}`（`rag-service.ts:252-257`），**每个会话一个独立集合**。检索前若集合尚未建立，直接返回空（`rag-service.ts:305`），不阻断主流程。

### 6.3 searchUserProfile —— 跨会话用户画像

写入 `user_profile` 共享集合（`rag-service.ts:341-365`）。`kind` 区分来源：`planner_thinking`（规划推理）/ `interrupt_feedback`（用户拒绝·选择·补充）/ `preference`（显式偏好）。**这是「越用越懂用户」的核心**——画像跨会话沉淀，下次新对话也能召回。

### 6.4 searchTaskSteps —— 用户做过什么

写入 `task_steps` 共享集合（`rag-service.ts:481-509`），文本由「标题 + 描述 + 预期成果」拼成。供后续会话召回「用户以前做过类似的某类任务」，对齐工作模式。

> 💡 类比：四种检索就像四种「提问姿势」——
> - `search` 问「代码库里哪段相关？」
> - `searchConversation` 问「咱们刚才聊到哪了？」
> - `searchUserProfile` 问「这人平时啥习惯？」
> - `searchTaskSteps` 问「他以前干过啥活？」

### 6.5 拼回 AgentLoop：injectRetrievalContext

`agent-loop.ts` 的 `injectRetrievalContext()`（`agent-loop.ts:1266-1304`）在「计划执行前 / 每步开始前」一次性把三类召回拼成**一条合成 user 消息**塞进 `this.messages`：

```ts
// agent-loop.ts:1266-1300（逻辑提炼）
private async injectRetrievalContext(userText: string): Promise<void> {
  const parts: string[] = [];
  // ① 本会话历史
  const mem = await this.ragService.searchConversation(this.sessionId, userText, 3);
  if (mem.length) parts.push("[Previous conversation context]\n" + ...);
  // ② 跨会话画像（仅未注入 system prompt 时兜底）
  if (!this.profileInjected) {
    const prof = await this.ragService.searchUserProfile(userText, 3);
    if (prof.length) parts.push("[User profile (learned from past sessions)]\n" + ...);
  }
  // ③ 过往任务
  const task = await this.ragService.searchTaskSteps(userText, 3);
  if (task.length) parts.push("[Related past tasks]\n" + ...);
  if (parts.length) this.messages.push({ role: "user", content: parts.join("\n\n") });
}
```

> ⚠️ 成本护栏：`injectRetrievalContext` **只在进入任务时一次性注入**，不是每 token 都检索（否则 embedding 成本爆炸）。各检索失败均为 best-effort 降级（返回空、继续）。

---

## 7. 增量索引：indexDirectory 的 mtime 跳过

`indexDirectory()`（`rag-service.ts:100-192`）是「离线建索引」入口：扫目录 → 切块 → 批量 embed → 写入 `code` 集合。

它用**文件修改时间（mtime）做增量**：

```ts
// rag-service.ts:46-50（注释）
private indexMeta: Map<string, number> = new Map(); // filePath → 上次索引时的 mtimeMs

// rag-service.ts:135-139（截取）
if (!options.forceReindex) {
  const prevMtime = this.indexMeta.get(filePath);
  if (prevMtime === stat.mtimeMs) continue; // 文件没动过 → 跳过，不重复 embedding
}
```

**为什么用 mtime 而不是内容 hash？**

- embedding 一次调用要花钱、要网络往返。几百个文件全量重算很贵。
- mtime 是操作系统免费提供的「文件是否变过」信号，O(1) 比较即可跳过未改文件。
- `forceReindex: true` 可强制全量重建（忽略 mtime）。

其它实现细节：

- **分批**：每 `BATCH_SIZE = 20` 个文件合并成一次 `embed()` 请求（`rag-service.ts:110-111,167`），减少网络往返。
- **超大小跳过**：`stat.size > maxFileSize`(200KB) 直接 `continue`。
- **失败安全**：单个文件读不出/解析异常 → 静默 `catch` 跳过，不阻断整体索引。
- **gitignore**：`loadGitignore()` + `scanFiles()` 会跳过 `.gitignore` 命中的路径和 `node_modules`（`rag-service.ts:570-616`）。

> 💡 类比：mtime 增量索引像「只重新拍‘今天改动过的文件’的照片」，没动的旧照片直接复用——既快又省。代价是：若你改了文件内容但 mtime 被工具重置成旧值，可能漏索引（极端情况用 `forceReindex`）。

---

## 8. 存储位置

所有向量集合持久化在：

```text
<workspacePath>/.aitool/rag/
├── code/            # 代码向量集合
├── sessions_<id>/   # 每个会话一个目录
├── user_profile/    # 跨会话用户画像
└── task_steps/      # 过往任务步骤
```

路径在 `RagService` 构造时确定（`rag-service.ts:56-57`）：

```ts
const dbPath = path.join(config.workspacePath, ".aitool", "rag");
this.cm = new CollectionManager(dbPath);
```

> ⚠️ 易错点：`.aitool/` 通常应加入 `.gitignore`，否则向量库会被误提交进仓库（体积大、且含对话内容）。

---

## 9. 成本与注意点

- **embedding 调用成本**：每索引一块、每检索一次都要调远程 API。一个中等仓库可能数千块 → 首次 `indexDirectory` 会有明显费用与时延。`BATCH_SIZE=20` 批处理已在减少请求数，但仍建议只对必要目录索引。
- **检索失败非致命**：所有 `search*` 方法在集合不存在 / 创建异常时返回空数组（`rag-service.ts:305,447,522` 等），绝不抛错打断主对话。
- **维度一致性**：`dimension` 由 `EmbeddingProvider` 决定，必须和 `getOrCreate` 时一致（见 §5）。换 embedding 模型后老集合维度不匹配，需 `clearIndex()` / 删 `.aitool/rag` 重建。
- **画像膨胀**：`digestProfile()`（agent-loop）有 30s 频率限制和 0.9 相似度去重（`agent-loop.ts:1335-1394`），但仍建议定期 `clearUserProfile()` 清理。
- **content 不入库**：`search()` 的 `content` 为空，正文按需从磁盘读（§6.1）。

---

## 10. 关键源码地图

- `packages/core/src/rag/rag-service.ts` —— RAG 总服务：`indexDirectory` / `search` / `indexConversation`+`searchConversation` / `indexUserProfile`+`searchUserProfile` / `indexTaskStep`+`searchTaskSteps` / `clearIndex` / `getStats`
- `packages/core/src/rag/chunker.ts` —— `chunkFile` / `isIndexableFile` / `estimateTokens` / `CODE_EXTENSIONS` / `DEFAULT_CHUNK_SIZE` / `DEFAULT_CHUNK_OVERLAP`
- `packages/core/src/rag/embedding-provider.ts` —— `EmbeddingProvider` 接口 / `OpenAIEmbeddingProvider` / `PROVIDER_ENDPOINTS`（智谱专属 endpoint）
- `packages/core/src/rag/collection-manager.ts` —— `CollectionManager`：`getOrCreate` / `insert` / `query` / `drop` / `listNames` / `listAll`；字段定义 `CODE_FIELDS` / `SESSION_FIELDS` / `USER_PROFILE_FIELDS` / `TASK_STEP_FIELDS`
- `packages/core/src/rag/rag-types.ts` —— 共享类型：`RagConfig` / `SearchResult` / `ConversationTurn` / `UserProfileEntry` / `TaskStepIndexEntry` / `IndexStats` 等
- `packages/core/src/agent/agent-loop.ts` —— `injectRetrievalContext`（§6.5）/ `indexTurnMemory` / `recordUserProfile` / `digestProfile`（详见 session-memory.md）
