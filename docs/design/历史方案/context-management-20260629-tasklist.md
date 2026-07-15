> [历史归档 2026-07-15 归入 docs/design/历史方案] 本文件由另一 agent（monkeycode）编写，主题已被现役文档取代 —— 对应功能均已实施完毕，本任务清单仅作历史留档。仅作设计演进留档，请勿作为最新实现依据。

# 智能体上下文管理与任务执行 -- 实施任务清单

> **完整工时预估**: 约 24 小时 (3 个工作日)
> **文件总计**: 新增 15 个, 修改 11 个

---

## Phase 0: 基础设施 (类型定义 + 配置, 1h)

### Task 0.1 -- 扩展 core 包基础类型

**目标**: 将设计文档中的新数据类型添加到 core 包的门面中，确保后续模块可以直接引用。

**新建文件**: 无 (仅修改现有文件)

**修改**: `packages/core/src/index.ts`

具体改动:

```
在 index.ts 中追加以下类型导出:

// 第 ~85 行 (ToolResult 定义之后) 新增:
export interface ConversationThread {
  id: string;
  name: string;
  summary: string;
  parentThreadId?: string;
  turnIds: number[];
  keyFacts: KeyFact[];
  status: 'active' | 'archived';
  createdAt: number;
  updatedAt: number;
}

export interface KeyFact {
  id: string;
  category: 'decision' | 'requirement' | 'constraint' | 'finding';
  content: string;
  turnId: number;
  timestamp: number;
}

export interface ExecutionConfig {
  mode: 'direct' | 'plan';
  autoConfirm: {
    safeOperations: boolean;
    destructiveOperations: boolean;
    complexityThreshold: number;
  };
  interrupt: {
    enabled: boolean;
    atAnyStep: boolean;
  };
  evaluate: {
    autoSuggest: boolean;
    maxIterations: number;
  };
}

export interface TaskIntent {
  goal: string;
  scope: { files: string[]; operations: string[]; riskLevel: 'low' | 'medium' | 'high' };
  constraints: string[];
  missingInfo: string[];
}

export interface TaskStep {
  id: string;
  index: number;
  description: string;
  safety: { level: 'safe' | 'caution' | 'danger'; reason?: string };
  complexity: number;
  dependencies: number[];
  status: 'pending' | 'in_progress' | 'completed' | 'failed' | 'skipped' | 'paused';
  requiresConfirm: boolean;
}

export interface TaskPlan {
  id: string;
  steps: TaskStep[];
  totalComplexity: number;
  estimatedDuration: string;
}

export interface ExecutionResult {
  planId: string;
  steps: TaskStep[];
  summary: { succeeded: number; failed: number; skipped: number; totalTime: number };
  goalAchieved: boolean;
  suggestion?: string;
}
```

---

### Task 0.2 -- 扩展 web 前端类型

**修改**: `packages/web/src/types.ts`

具体改动:

```
在现有 WSMessage 类型定义后追加新的 WebSocket 事件类型:

// 在 line ~15 位置追加到 WSMessage 联合类型:

type WSMessage =
  | { type: 'text'; content?: string; ... }
  | { type: 'tool_start'; toolName?: string; ... }
  // ... 现有类型 ...
  // ---- 以下为新增 ----
  | { type: 'intent_analyzed'; intent: import('@ai-tool/core').TaskIntent }
  | { type: 'plan_created'; plan: import('@ai-tool/core').TaskPlan }
  | { type: 'confirm_required'; stepIndex: number; stepDescription: string; reason: string; safety: string }
  | { type: 'step_started'; stepIndex: number; stepDescription: string }
  | { type: 'step_completed'; stepIndex: number; summary: string }
  | { type: 'step_failed'; stepIndex: number; error: string }
  | { type: 'execution_completed'; result: import('@ai-tool/core').ExecutionResult }
  | { type: 'execution_suggestion'; message: string }
  | { type: 'context_hint'; hint: { label: string; topics: string[]; turnCount: number; keyFactCount: number } };
```

---

### Task 0.3 -- 前端 settings store 新增执行配置

**修改**: `packages/web/src/stores/settings.ts`

具体改动:

```
1. 在 AppSettings 接口中新增字段 (line ~18):

export interface AppSettings {
  // ...现有字段...
  execution: {        // <-- 新增
    mode: 'direct' | 'plan';
    autoConfirmSafe: boolean;
    autoConfirmDestructive: boolean;
    complexityThreshold: number;
    interruptEnabled: boolean;
    autoSuggest: boolean;
    maxIterations: number;
  };
}

2. 在 settings 默认值中新增 (line ~29):

settings.value = {
  // ...现有默认值...
  execution: {                        // <-- 新增
    mode: 'direct',
    autoConfirmSafe: true,
    autoConfirmDestructive: false,
    complexityThreshold: 3,
    interruptEnabled: true,
    autoSuggest: true,
    maxIterations: 3,
  },
};
```

---

## Phase 1: 上下文管理核心层 (5 个新文件, 3h)

### Task 1.1 -- 实现 TopicDetector

**新建**: `packages/core/src/context/topic-detector.ts`

```
导入依赖:
  - EmbeddingProvider (from '../rag/embedding-provider')
  - ConversationThread (from '../index')

类结构:
  export class TopicDetector {
    private embeddingProvider: EmbeddingProvider;
    private similarityThreshold: number;  // 0.7
    private newTopicThreshold: number;    // 0.4

    constructor(provider: EmbeddingProvider, thresholds?: { match: number; new: number })

    // 核心方法: 检测当前消息属于哪个话题
    async detect(
      message: string,
      threads: ConversationThread[]
    ): Promise<{ threadId?: string; isNewThread: boolean; confidence: number }>

    // 辅助: 计算两个向量的余弦相似度
    private cosineSimilarity(a: number[], b: number[]): number

    // 调用 LLM 生成话题名称 (可选, 仅在新话题时)
    async generateName(
      firstMessage: string,
      provider: import('../index').LLMProvider
    ): Promise<string>
  }

实现逻辑:
  detect():
    1. 调用 embeddingProvider.embed([message]) 获取向量
    2. 遍历 threads, 对每个 thread.summary 做 embedding 并计算余弦相似度
       - 如果 threads 已有缓存的 summary embedding, 直接使用
    3. 取最高相似度:
       - > similarityThreshold → 返回该 threadId
       - < newTopicThreshold → 标记 isNewThread
       - 中间值 → 取最近活跃的 thread (updatedAt 最大)
    4. 返回结果

  cosineSimilarity():
    standard 实现: dot(a,b) / (|a| * |b|)

  generateName():
    构造 prompt: "为以下对话起一个5字以内的中文名称: {firstMessage}"
    调用 provider.chat() 同步等待返回
```

**验证**: 单元测试 -- 构造 3 个话题, 输入一条语义相关的消息, 验证匹配到正确话题

---

### Task 1.2 -- 实现 MemoryRetriever

**新建**: `packages/core/src/context/memory-retriever.ts`

```
导入依赖:
  - RagService, MemorySearchResult (from '../rag/rag-service')
  - ConversationThread, KeyFact (from '../index')

类结构:
  export class MemoryRetriever {
    private ragService: RagService;
    private maxRetrieve: number;    // 5
    private maxInject: number;      // 3

    constructor(ragService: RagService, config?: { maxRetrieve: number; maxInject: number })

    // 核心方法: 检索与当前查询相关的历史记忆
    async retrieve(
      sessionId: string,
      query: string,
      currentThread?: ConversationThread,
      recentTurnIds?: number[]
    ): Promise<{
      turns: MemorySearchResult[];
      relevantFacts: KeyFact[];
      threadSummaries: { name: string; summary: string }[];
    }>

    // 排序: 按 (语义相似度*0.6 + 时间新鲜度*0.2 + 话题关联*0.2) 综合评分
    private rankResults(
      results: MemorySearchResult[],
      currentThread?: ConversationThread
    ): MemorySearchResult[]
  }

实现逻辑:
  retrieve():
    1. ragService.searchConversation(sessionId, query, this.maxRetrieve)
    2. 过滤掉 turnId 在 recentTurnIds 中的轮次 (避免重复)
    3. rankResults() 重排序
    4. 取前 maxInject 条
    5. 如果 currentThread 存在:
       - 提取 currentThread.keyFacts 中与当前话题相关的
       - 从其他活跃 thread 提取摘要
    6. 返回完整结果
```

**验证**: 单元测试 -- 预置 10 条会话记忆, 检索关键词, 验证结果按相关性排序

---

### Task 1.3 -- 实现 ThreadManager

**新建**: `packages/core/src/context/thread-manager.ts`

```
导入依赖:
  - ConversationThread, KeyFact, TaskStep (from '../index')

类结构:
  export class ThreadManager {
    private threads: Map<string, ConversationThread[]>;  // sessionId → threads[]
    private keyFacts: Map<string, KeyFact[]>;            // sessionId → facts[]
    private turnToThread: Map<string, Map<number, string>>; // sessionId → turnId → threadId

    constructor()

    // CRUD
    createThread(sessionId: string, name?: string): ConversationThread
    getThreads(sessionId: string): ConversationThread[]
    getActiveThreads(sessionId: string): ConversationThread[]
    getThread(sessionId: string, threadId: string): ConversationThread | undefined

    // 轮次管理
    addTurnToThread(sessionId: string, threadId: string, turnId: number): void
    getThreadForTurn(sessionId: string, turnId: number): ConversationThread | undefined

    // 摘要
    updateThreadSummary(sessionId: string, threadId: string, summary: string): void

    // 事实管理
    addKeyFact(sessionId: string, fact: KeyFact): void
    getKeyFactsForThread(sessionId: string, threadId: string): KeyFact[]

    // 归档/清理
    archiveThread(sessionId: string, threadId: string): void

    // 判断是否触发摘要阈值
    shouldSummarize(sessionId: string, threadId: string, threshold: number): boolean
  }

实现细节:
  - threads 和 keyFacts 使用内存 Map (与当前 AgentService 的 messageStore 一致)
  - createThread 自动生成 name: "新话题 {index}"
  - addTurnToThread 维护 turnToThread 映射
  - shouldSummarize: 如果 thread.turnIds.length >= threshold, 返回 true
```

**验证**: 单元测试 -- 创建 3 个话题, 添加轮次, 验证映射关系正确

---

### Task 1.4 -- 实现 ContextComposer (核心编排器)

**新建**: `packages/core/src/context/context-composer.ts`

```
导入依赖:
  - Message, LLMProvider, ConversationThread (from '../index')
  - ContextComposer 需要注入: MemoryRetriever, ThreadManager

类结构:
  export class ContextComposer {
    private memoryRetriever: MemoryRetriever;
    private threadManager: ThreadManager;
    private provider: LLMProvider;  // 用于 countTokens
    private config: {
      shortTermTurns: number;        // 3
      maxContextTokens: number;      // 8192
      summaryMaxChars: number;       // 500
    };

    constructor(
      memoryRetriever: MemoryRetriever,
      threadManager: ThreadManager,
      provider: LLMProvider,
      config?: Partial<{ shortTermTurns: number; maxContextTokens: number; summaryMaxChars: number }>
    )

    // 主入口: 组装最终发送给 LLM 的消息列表
    async compose(
      sessionId: string,
      currentMessage: string,
      recentMessages: Message[],  // L1: 最近的完整消息
      turnId: number
    ): Promise<{
      messages: Message[];
      metadata: {
        topicsReferenced: string[];
        turnsRetrieved: number[];
        tokenBreakdown: { systemPrompt: number; topicSummaries: number; memoryTurns: number; recentMessages: number; currentMessage: number; total: number };
      };
    }>

    // 内部方法:
    private async buildTopicSection(sessionId: string, currentThread?: ConversationThread): Promise<Message>
    private async buildMemorySection(sessionId: string, query: string, currentThread?: ConversationThread, recentTurnIds?: number[]): Promise<Message[]>
    private buildRecentSection(recentMessages: Message[]): Message[]
    private async allocateBudget(sections: { name: string; priority: number; estimatedTokens: number }[], totalTokens: number): Promise<Map<string, number>>
  }

实现逻辑:
  compose():
    1. 获取当前话题 (threadManager.getThreadForTurn) 和活跃话题列表
    2. 调用 buildTopicSection: 当前话题摘要 + 相关话题摘要 → 1条 Message
    3. 调用 buildMemorySection: 语义检索相关历史 → N条 Message
    4. buildRecentSection: 最近 shortTermTurns 轮完整消息
    5. 当前消息: { role: 'user', content: currentMessage }
    6. allocateBudget: 按优先级动态分配 token 配额
       - systemPrompt: priority 0, 保底 15%
       - topicSection: priority 1, 最多 10%
       - memorySection: priority 2, 最多 20%
       - recentSection: priority 3, 最多 35%
       - currentMessage: priority 4, 保底余下全部
    7. 组装 messages[] 数组
    8. countTokens 校验, 超限时对 memorySection 做降级 (改用摘要而非全文)
    9. 返回 messages + metadata

  buildTopicSection():
    - 当前话题 summary 直接取用
    - 其他活跃话题取 summary 字段, 截断到 summaryMaxChars
    - 组装为: "[上下文] 当前正在: {summary} | 已完成: {facts}"

  buildMemorySection():
    1. memoryRetriever.retrieve()
    2. 每个结果转为 Message: { role: 'user', content: '[历史参考] {turn.content}' }
```

**验证**: 集成测试 -- 模拟 5 轮对话 (3 个话题), 传入第 6 轮消息, 验证组装结果:
  - 与当前话题相关的历史轮次出现在结果中
  - 无关话题的轮次被过滤
  - token 总数不超过 maxContextTokens * 0.9

---

### Task 1.5 -- 实现 PostProcessor

**新建**: `packages/core/src/context/post-processor.ts`

```
导入依赖:
  - RagService, ConversationTurn (from '../rag/rag-service')
  - ThreadManager (from './thread-manager')
  - Message, ConversationThread (from '../index')

类结构:
  export class PostProcessor {
    private ragService: RagService;
    private threadManager: ThreadManager;

    constructor(ragService: RagService, threadManager: ThreadManager)

    // 主入口: LLM 回复完成后处理
    async process(
      sessionId: string,
      turnId: number,
      threadId: string,
      userMessage: string,
      assistantMessage: string,
      options?: { skipIndexing?: boolean }
    ): Promise<{
      indexingQueued: boolean;
      shouldSummarize: boolean;
      summary?: string;
    }>

    // 异步索引对话轮次 (不阻塞主流程)
    private async indexTurnAsync(sessionId: string, turns: ConversationTurn[]): Promise<void>
  }

实现逻辑:
  process():
    1. fire-and-forget: indexTurnAsync(sessionId, [{ turnId, role:'user', content:userMessage }, { turnId, role:'assistant', content:assistantMessage }])
    2. threadManager.addTurnToThread(sessionId, threadId, turnId)
    3. 检查 threadManager.shouldSummarize()
       - 如果超过阈值: 调用 generateSummary (见 Task 1.1 的 generateName 模式)
       - 通过 provider.chat() 发送摘要请求
    4. 返回 { indexingQueued: true, shouldSummarize: true/false }
```

---

## Phase 2: 任务规划层 (4 个新文件, 3h)

### Task 2.1 -- 实现 IntentAnalyzer

**新建**: `packages/core/src/planning/intent-analyzer.ts`

```
导入依赖:
  - LLMProvider, Message, TaskIntent (from '../index')

类结构:
  export class IntentAnalyzer {
    private provider: LLMProvider;

    constructor(provider: LLMProvider)

    async analyze(message: string, contextMessages?: Message[]): Promise<TaskIntent>

    async refineWithFeedback(
      intent: TaskIntent,
      userFeedback: string
    ): Promise<TaskIntent>
  }

实现逻辑:
  analyze():
    1. 构造分析 prompt:
       ```
       分析以下用户请求，按 JSON 格式输出:
       {
         "goal": "一句话描述目标",
         "scope": { "files": ["涉及文件"], "operations": ["操作类型(read/write/delete/search/run)"], "riskLevel": "low/medium/high" },
         "constraints": ["约束条件"],
         "missingInfo": ["缺少的信息"]
       }
       
       用户请求: {message}
       ```
    2. 如果有 contextMessages, 追加 "历史上下文: {contextMessages}"
    3. 调用 provider.chat() → 等待完整回复
    4. 从回复中提取 JSON → parse 为 TaskIntent
    5. 解析失败时回退: 返回基本 TaskIntent (goal=message, riskLevel='medium')

  refineWithFeedback():
    将用户补充信息追加到 prompt 中重新分析
```

**验证**: 单元测试 -- 输入 "帮我写个 Python 脚本读 CSV 并输出 JSON"
  - 验证 goal 包含关键词
  - 验证 operations 包含 read/write
  - 验证 missingInfo 非空 (缺少文件路径)

---

### Task 2.2 -- 实现 TaskPlanner

**新建**: `packages/core/src/planning/task-planner.ts`

```
导入依赖:
  - LLMProvider, TaskIntent, TaskPlan, TaskStep (from '../index')

类结构:
  export class TaskPlanner {
    private provider: LLMProvider;

    constructor(provider: LLMProvider)

    async plan(intent: TaskIntent): Promise<TaskPlan>

    async modifyPlan(plan: TaskPlan, userChanges: string): Promise<TaskPlan>

    // 评估步骤的安全等级
    private assessSafety(stepDescription: string): 'safe' | 'caution' | 'danger'
  }

实现逻辑:
  plan():
    1. 构造规划 prompt:
       ```
       将以下任务分解为有序执行步骤，每个步骤包含:
       - description: 步骤描述
       - 判断此步骤的安全等级:
         "safe": 只读操作 (读取文件、搜索代码)
         "caution": 修改操作 (写入文件、执行非破坏性命令)
         "danger": 删除操作、修改系统文件、执行危险命令
       - complexity: 预估子步骤数 (1-10)
       - dependencies: 依赖的步骤序号列表
       
       任务目标: {intent.goal}
       约束条件: {intent.constraints.join(', ')}
       
       以 JSON 输出: { "steps": [{ "index":1, "description":"...", ... }] }
       ```
    2. 调用 provider.chat() → 解析 JSON → 构建 TaskStep[]
    3. 为每个 step 设置:
       - id: crypto.randomUUID()
       - status: 'pending'
       - requiresConfirm: false (由 AutoConfirmGate 后续决定)
    4. 填充 TaskPlan: id, steps, totalComplexity, estimatedDuration (每步约 5s)

  assessSafety():
    关键词匹配:
    - 含 "read/list/search/find/grep/cat/show" → safe
    - 含 "delete/remove/rm/uninstall" → danger
    - 含 "write/create/edit/modify/patch" → caution
    - 含 "system/sudo/root/kill" → danger

  modifyPlan():
    根据用户修改意见重新生成, 保留原有的 planId
```

**验证**: 单元测试 -- 给定 "创建 Python 脚本读取 CSV 并输出 JSON"
  - 验证 steps 数量 >= 3 (分析文件→编写脚本→测试)
  - 验证第一个 step 的 safety === 'safe' (读取分析)

---

### Task 2.3 -- 实现 AutoConfirmGate

**新建**: `packages/core/src/planning/auto-confirm-gate.ts`

```
导入依赖:
  - ExecutionConfig, TaskStep (from '../index')

类结构:
  export class AutoConfirmGate {
    private config: ExecutionConfig;

    constructor(config: ExecutionConfig)

    // 判断某个步骤是否需要用户确认
    check(step: TaskStep): { auto: boolean; reason?: string }

    // 批量检查, 返回需要确认的步骤列表
    checkAll(steps: TaskStep[]): { confirmed: TaskStep[]; pending: TaskStep[] }
  }

实现逻辑:
  check():
    - 如果 config.mode === 'plan': 所有步骤都需要确认 → { auto: false, reason: '计划模式' }
    - 如果 step.safety.level === 'safe' && config.autoConfirm.safeOperations: → { auto: true }
    - 如果 step.safety.level === 'danger' && !config.autoConfirm.destructiveOperations: → { auto: false, reason: '危险操作' }
    - 如果 step.complexity > config.autoConfirm.complexityThreshold: → { auto: false, reason: '复杂度较高' }
    - 否则: → { auto: true }

  checkAll():
    遍历 steps, 分类为 confirmed 和 pending
```

---

### Task 2.4 -- 实现 Evaluator

**新建**: `packages/core/src/planning/evaluator.ts`

```
导入依赖:
  - LLMProvider, ExecutionResult, TaskIntent (from '../index')

类结构:
  export class Evaluator {
    private provider: LLMProvider;
    private maxAutoIterations: number;
    private autoSuggestEnabled: boolean;

    constructor(provider: LLMProvider, config: { maxAutoIterations: number; autoSuggestEnabled: boolean })

    async evaluate(
      result: ExecutionResult,
      intent: TaskIntent,
      iterationCount: number
    ): Promise<{
      goalAchieved: boolean;
      suggestions: string[];
      shouldAutoContinue: boolean;
    }>
  }

实现逻辑:
  evaluate():
    1. 构造评估 prompt:
       ```
       原始目标: {intent.goal}
       执行结果: 成功 {result.summary.succeeded} 步, 失败 {result.summary.failed} 步
       各步骤摘要: {result.steps.map(s => s.description + ': ' + s.status).join(', ')}
       
       请判断: 目标是否已达成？如果未完全达成, 建议下一步操作 (最多3条)。
       
       输出 JSON: { "goalAchieved": true/false, "suggestions": ["..."] }
       注意: 仅输出 JSON, 不要有其他内容。
       ```
    2. 调用 provider.chat() → 解析 JSON
    3. 判断 autoContinue:
       - goalAchieved === false
       - suggestions.length > 0
       - iterationCount < maxAutoIterations
       - autoSuggestEnabled === true
    4. 返回
```

---

## Phase 3: AgentLoop 与服务层改造 (3 个文件修改, 3h)

### Task 3.1 -- AgentLoop 扩展

**修改**: `packages/core/src/agent/agent-loop.ts`

具体改动:

```
1. 扩展 AgentLoopConfig (line ~45):

   export interface AgentLoopConfig {
     // ...现有字段...
     contextComposer?: import('../context/context-composer').ContextComposer;   // 新增
     postProcessor?: import('../context/post-processor').PostProcessor;         // 新增
   }

2. 扩展 AgentLoop 类字段 (line ~58):

   private contextComposer: ContextComposer | null = null;   // 新增
   private postProcessor: PostProcessor | null = null;       // 新增
   private sessionId: string;                                // 已有, 使用它
   private turnCounter: number = 0;                          // 新增: 轮次计数器

3. 构造函数中赋值 (line ~87):

   this.contextComposer = config.contextComposer || null;
   this.postProcessor = config.postProcessor || null;
   this.sessionId = config.sessionId || 'default';
   this.turnCounter = 0;

4. run() 方法改造 -- 替换核心调用逻辑 (line ~265-285):

   OLD (line ~265-282):
     this.messages.push({ role: 'user', content: userMessage });
     for (let turn = 0; turn < this.maxTurns; turn++) {
       // ... token 检查 ...
       for await (const chunk of this.retryChat(this.messages, tools)) { ... }
     }

   NEW:
     this.turnCounter++;
     
     let activeMessages: Message[];
     
     if (this.contextComposer) {
       // 通过 ContextComposer 组装上下文
       const assembly = await this.contextComposer.compose(
         this.sessionId,
         userMessage,
         this.messages,  // L1 最近消息
         this.turnCounter
       );
       activeMessages = assembly.messages;
       // 推送 context_hint 给外部 (通过 yield)
       yield { 
         type: 'context_info' as any, 
         metadata: assembly.metadata 
       };
     } else {
       // 回退: 原有逻辑 (兼容)
       this.messages.push({ role: 'user', content: userMessage });
       activeMessages = this.messages;
     }

     for (let turn = 0; turn < this.maxTurns; turn++) {
       // ... token 检查 (使用 activeMessages) ...
       for await (const chunk of this.retryChat(activeMessages, tools)) { ... }
     }

5. run() 方法改造 -- 回复完成后处理 (在 line ~304 yield done 之前):

   if (this.postProcessor && fullContent) {
     const thread = this.postProcessor['threadManager']
       ?.getThreadForTurn(this.sessionId, this.turnCounter);
     if (thread) {
       this.postProcessor.process(
         this.sessionId,
         this.turnCounter,
         thread.id,
         userMessage,
         fullContent
       );
     }
   }

6. AgentEvent 类型扩展 (line ~34):

   新增一个 context_info 类型:
   export type AgentEvent = 
     | { type: 'text'; content: string }
     // ... 现有类型 ...
     | { type: 'context_info'; metadata: { ... } };  // 新增
```

### Task 3.2 -- AgentService 改造

**修改**: `packages/web/server/src/services/agent-service.ts`

具体改动:

```
1. 新增导入 (line ~1-6):

   import type { 
     ExecutionConfig, TaskIntent, TaskPlan, TaskStep, ExecutionResult 
   } from '@ai-tool/core';
   // 动态加载 core 模块后获取类:
   let ContextComposer: any = null;
   let MemoryRetriever: any = null;
   let ThreadManager: any = null;
   let TopicDetector: any = null;
   let PostProcessor: any = null;
   let IntentAnalyzer: any = null;
   let TaskPlanner: any = null;
   let AutoConfirmGate: any = null;
   let StepExecutor: any = null;
   let Evaluator: any = null;
   let OpenAIEmbeddingProvider: any = null;

2. loadCore() 扩建 (line ~8-14):

   async function loadCore() {
     if (AgentLoop) return;
     const core = await import('@ai-tool/core');
     AgentLoop = core.AgentLoop;
     createProviderFn = core.createProvider;
     ToolRegistry = core.ToolRegistry;
     // ---- 新增 ----
     ContextComposer = (await import('@ai-tool/core/context/context-composer')).ContextComposer;
     MemoryRetriever = (await import('@ai-tool/core/context/memory-retriever')).MemoryRetriever;
     ThreadManager = (await import('@ai-tool/core/context/thread-manager')).ThreadManager;
     TopicDetector = (await import('@ai-tool/core/context/topic-detector')).TopicDetector;
     PostProcessor = (await import('@ai-tool/core/context/post-processor')).PostProcessor;
     IntentAnalyzer = (await import('@ai-tool/core/planning/intent-analyzer')).IntentAnalyzer;
     TaskPlanner = (await import('@ai-tool/core/planning/task-planner')).TaskPlanner;
     AutoConfirmGate = (await import('@ai-tool/core/planning/auto-confirm-gate')).AutoConfirmGate;
     Evaluator = (await import('@ai-tool/core/planning/evaluator')).Evaluator;
   }

3. AgentService 新增字段:

   private threadManagers = new Map<string, any>();
   private contextComposers = new Map<string, any>();
   private embeddingProvider: any = null;
   private executionConfig: ExecutionConfig = { /* 默认值 */ };

4. 新增方法:

   async getOrCreateContextComposer(sessionId: string, provider: any): Promise<any>
   updateExecutionConfig(config: ExecutionConfig): void
```

---

### Task 3.3 -- 实现 StepExecutor

**新建**: `packages/web/server/src/services/step-executor.ts`

(注: 此文件放在 web/server 层而非 core, 因为它需要管理 AgentService 的生命周期和 WS 通信)

```
导入依赖:
  - EventEmitter (from 'events')
  - ExecutionConfig, TaskPlan, TaskStep, ExecutionResult (from '@ai-tool/core')

类结构:
  export class StepExecutor extends EventEmitter {
    private agentService: any;
    private autoConfirmGate: any;
    private evaluator: any;
    private config: ExecutionConfig;
    private isAborted: boolean = false;

    constructor(
      agentService: any,
      autoConfirmGate: any,
      evaluator: any,
      config: ExecutionConfig
    )

    // 核心方法: 按步骤执行计划
    async *execute(
      sessionId: string, 
      plan: TaskPlan,
      intent: TaskIntent
    ): AsyncGenerator<{
      type: 'step_start' | 'step_progress' | 'step_complete' | 'step_failed' | 'confirm_required' | 'execution_complete';
      // ...各类型的数据...
    }>

    abort(): void

    // 获取当前执行状态
    getProgress(): { current: number; total: number; completed: TaskStep[]; pending: TaskStep[] }
  }

实现逻辑:
  execute():
    const startTime = Date.now();
    const result: ExecutionResult = { planId: plan.id, steps: [...plan.steps], summary: { succeeded:0, failed:0, skipped:0, totalTime:0 }, goalAchieved: false };
    
    for (let i = 0; i < result.steps.length; i++) {
      if (this.isAborted) break;
      
      const step = result.steps[i];
      
      // 跳过已失败的依赖步骤
      if (step.dependencies.some(depIdx => {
        const dep = result.steps.find(s => s.index === depIdx);
        return dep?.status === 'failed' || dep?.status === 'skipped';
      })) {
        step.status = 'skipped';
        continue;
      }
      
      // 自动确认检查
      const confirm = this.autoConfirmGate.check(step);
      if (!confirm.auto) {
        step.status = 'paused';
        yield { type: 'confirm_required', step };
        // 等待外部通过 resume() 继续, 或 abort()
        continue;
      }
      
      step.status = 'in_progress';
      yield { type: 'step_start', step };
      
      try {
        // 调用 AgentService.runAgent 执行此步骤
        // 流式转发 text/tool_start/tool_end 事件为 step_progress
        result.summary.succeeded++;
        step.status = 'completed';
      } catch (err) {
        result.summary.failed++;
        step.status = 'failed';
        yield { type: 'step_failed', step, error: err.message };
      }
    }
    
    result.summary.totalTime = Date.now() - startTime;
    result.goalAchieved = result.summary.failed === 0;
    yield { type: 'execution_complete', result };
```

---

## Phase 4: WebSocket 协议扩展 (1 个文件修改, 1h)

### Task 4.1 -- WebSocket 处理器扩展

**修改**: `packages/web/server/src/app.ts` (或 WS handler 所在文件)

```
在 WS message 处理中加入新的事件类型处理:

switch (parsed.type) {
  case 'chat':       // 现有: 发送消息
  case 'cancel':     // 现有: 取消
  // ---- 新增 ----
  case 'skip_step':  // 跳过当前步骤
  case 'retry_step':  // 重试失败步骤
  case 'abort':      // 中止全部执行
    break;
}
```

同时修改 `agent-service.ts`:

```
1. 新增 WebSocket 事件处理:
   - 'context_hint': ContextComposer 组装完成后推送
   - 'confirm_required': AutoConfirmGate 判断需要确认时推送
   - 'execution_suggestion': Evaluator 评估后推送

2. runAgent() 方法中, 在 for await (event) 循环内处理新的 event 类型:
   case 'context_info':
     this.emit('agentEvent', sessionId, { type: 'context_hint', ...event.metadata });
     continue;
```

---

## Phase 5: 后端端点 (1 个新文件 + 2 个修改, 1.5h)

### Task 5.1 -- 新增 task 路由

**新建**: `packages/web/server/src/routes/task.ts`

```
导入: Router, agentService, stepExecutor 等

路由:
  POST /api/task/analyze
    输入: { sessionId, message }
    处理: IntentAnalyzer.analyze(message)
    输出: TaskIntent

  POST /api/task/plan
    输入: { sessionId, intent: TaskIntent }
    处理: TaskPlanner.plan(intent)
    输出: TaskPlan

  POST /api/task/execute
    输入: { sessionId, plan: TaskPlan, intent: TaskIntent }
    处理: 通过 WS 流式推送 StepExecutor.execute() 的事件
    输出: { status: 'started', sessionId }

  POST /api/task/confirm
    输入: { sessionId, stepIndex, action: 'accept' | 'skip' | 'modify', modification?: string }
    处理: StepExecutor 状态机处理
    输出: { status: 'ok' }

  POST /api/task/abort
    输入: { sessionId }
    处理: StepExecutor.abort()
    输出: { status: 'aborted' }
```

### Task 5.2 -- 注册路由

**修改**: `packages/web/server/src/index.ts`

```
添加: import { taskRouter } from './routes/task.js'
添加: app.use('/api/task', taskRouter)
```

### Task 5.3 -- 新增执行配置端点

**修改**: `packages/web/server/src/routes/config.ts` (如果不存在则新建)

```
添加:
  GET /api/config/execution → 返回当前 ExecutionConfig
  PUT /api/config/execution → 更新 ExecutionConfig → 同步到 AgentService
```

---

## Phase 6: 前端 Settings 面板扩展 (1 个文件修改, 1h)

### Task 6.1 -- SettingsPanel 新增执行模式配置

**修改**: `packages/web/src/components/SettingsPanel.vue`

在现有 "Agent 配置" section 后面新增 "执行模式" section:

```
UI 结构 (在 line 42 附近, 外观设置之前):

<!-- 执行模式 -->
<div class="settings-section">
  <h3 class="section-title">执行模式</h3>
  
  <div class="setting-row">
    <label class="setting-label">默认模式</label>
    <select v-model="execution.mode" class="setting-select">
      <option value="direct">直接执行</option>
      <option value="plan">先计划后确认</option>
    </select>
  </div>
  
  <div class="setting-row">
    <label class="setting-label">安全操作自动确认</label>
    <input type="checkbox" v-model="execution.autoConfirmSafe" />
  </div>
  
  <div class="setting-row">
    <label class="setting-label">复杂度阈值 (超过触发确认)</label>
    <input type="range" min="1" max="10" v-model.number="execution.complexityThreshold" />
    <span>{{ execution.complexityThreshold }}</span>
  </div>
  
  <div class="setting-row">
    <label class="setting-label">允许中断执行</label>
    <input type="checkbox" v-model="execution.interruptEnabled" />
  </div>
  
  <div class="setting-row">
    <label class="setting-label">执行后自动追问</label>
    <input type="checkbox" v-model="execution.autoSuggest" />
  </div>
</div>
```

添加对应的 data binding (在 script 中):

```
const execution = computed({
  get: () => settingsStore.settings.execution,
  set: (val) => settingsStore.updateSettings({ execution: val })
});
```

---

## Phase 7: 前端上下文 UI 组件 (3 个新文件, 3h)

### Task 7.1 -- ContextHintBar

**新建**: `packages/web/src/components/ContextHintBar.vue`

```
状态: 可折叠/展开

Props:
  hint: { label: string; topics: string[]; turnCount: number; keyFactCount: number } | null

模板:
  <div v-if="hint" class="context-hint">
    <button class="ch-toggle" @click="expanded = !expanded">
      {{ expanded ? '收起' : '展开' }} · {{ hint.label }}
    </button>
    <div v-if="expanded" class="ch-details">
      <p>引用话题: {{ hint.topics.join(', ') }}</p>
      <p>历史轮次: {{ hint.turnCount }} 轮</p>
      <p>关键事实: {{ hint.keyFactCount }} 条</p>
    </div>
  </div>

样式:
  浅色背景条, 位于消息列表顶部, 不占流式空间
  border-bottom, padding 8px 16px, font-size 12px
  折叠/展开动画
```

### Task 7.2 -- TopicTabs

**新建**: `packages/web/src/components/TopicTabs.vue`

```
依赖: useSession composable

模板:
  <div class="topic-tabs" v-if="topics.length > 0">
    <button 
      v-for="topic in topics" :key="topic.id"
      :class="['tab', { active: topic.id === activeTopicId }]"
      @click="switchTopic(topic.id)"
    >
      {{ topic.name }}
    </button>
    <button class="tab tab-new" @click="newTopic">+</button>
  </div>

逻辑:
  onMounted → GET /api/session/:id/topics → 获取当前会话的话题列表
  switchTopic(id) → GET /api/session/:id/topics/:tid → 加载话题上下文 → 更新 ChatPanel
  newTopic() → sessionStore.createThread()

样式:
  水平标签栏, 与 StatusBar 并排, 暗色背景
  active 标签有下划线
  new 标签用虚线边框
```

### Task 7.3 -- TopicPanel

**新建**: `packages/web/src/components/TopicPanel.vue`

```
模板:
  <div class="topic-panel">
    <div class="tp-header">
      <span>话题</span>
      <button @click="newTopic">+</button>
    </div>
    <div class="tp-list">
      <div v-for="topic in topics" :key="topic.id" class="tp-item" @click="selectTopic(topic.id)">
        <span class="tp-name">{{ topic.name }}</span>
        <span class="tp-count">{{ topic.turnIds.length }} 轮</span>
        <span class="tp-status" :class="topic.status"></span>
      </div>
    </div>
  </div>

此组件在侧栏中替换或与 SessionList 并列显示
```

---

## Phase 8: 前端执行 UI 组件 (3 个新文件, 3h)

### Task 8.1 -- ExecutionPanel

**新建**: `packages/web/src/components/ExecutionPanel.vue`

```
Props:
  steps: TaskStep[] | null        // 当前执行的步骤列表
  currentStep: number             // 当前执行到的步骤索引

模板:
  <div v-if="steps" class="execution-panel">
    <div class="ep-header">
      <span>执行计划 ({{ steps.length }} 步)</span>
      <span v-if="isRunning">进行中...</span>
      <span v-else-if="isDone">完成</span>
      <button v-if="isRunning" @click="abort">中止</button>
    </div>
    <div class="ep-progress">
      <div class="ep-bar" :style="{ width: progressPercent + '%' }"></div>
    </div>
    <div class="ep-steps">
      <div 
        v-for="step in steps" :key="step.index"
        :class="['ep-step', step.status]"
      >
        <span class="ep-status-icon">{{ statusIcon(step.status) }}</span>
        <span class="ep-desc">{{ step.description }}</span>
        <span :class="['ep-safety', step.safety.level]">{{ step.safety.level }}</span>
      </div>
    </div>
    <div v-if="confirmStep" class="ep-confirm">
      <ConfirmDialog :step="confirmStep" @confirm="accept" @skip="skip" @abort="abort" />
    </div>
  </div>

computed:
  isRunning → steps.some(s => s.status === 'in_progress')
  isDone → steps.every(s => s.status === 'completed' || s.status === 'failed' || s.status === 'skipped')
  progressPercent → completedCount / totalCount * 100

样式:
  - 固定在 ChatPanel 和 StatusBar 之间
  - 高度自适应 (最大 250px, 超出滚动)
  - 每步左侧状态图标: pending=○, in_progress=◉(旋转), completed=✓, failed=✗
  - safety 标签颜色: safe=绿色, caution=黄色, danger=红色
```

### Task 8.2 -- ConfirmDialog

**新建**: `packages/web/src/components/ConfirmDialog.vue`

```
Props:
  step: TaskStep | null

Emit:
  confirm, skip, abort

模板 (Modal 弹窗):
  <div v-if="step" class="confirm-overlay">
    <div class="confirm-dialog">
      <h3>需要确认</h3>
      <p class="confirm-desc">{{ step.description }}</p>
      <p v-if="step.safety.reason" class="confirm-reason danger">
        注意: {{ step.safety.reason }}
      </p>
      <div class="confirm-actions">
        <button @click="$emit('skip')">跳过</button>
        <button class="btn-danger" @click="$emit('abort')">中止全部</button>
        <button class="btn-primary" @click="$emit('confirm')">确认执行</button>
      </div>
    </div>
  </div>

样式:
  - 半透明遮罩 overlay
  - 居中弹窗, 圆角, 暗色背景
  - danger 文字红色
  - 三个按钮: 跳过/中止/确认
```

### Task 8.3 -- PlanPreview

**新建**: `packages/web/src/components/PlanPreview.vue`

```
Props:
  intent: TaskIntent | null
  plan: TaskPlan | null

Emit:
  confirm, modify, cancel

模板:
  <div v-if="intent && plan" class="plan-preview-overlay">
    <div class="plan-preview">
      <h3>执行计划</h3>
      
      <div class="pp-intent">
        <span>目标: </span><strong>{{ intent.goal }}</strong>
        <span v-if="intent.scope.riskLevel === 'high'" class="risk-high">高风险</span>
        <span v-else-if="intent.scope.riskLevel === 'medium'" class="risk-medium">中风险</span>
      </div>
      
      <div class="pp-steps">
        <div v-for="step in plan.steps" :key="step.index" class="pp-step">
          <span class="pp-index">{{ step.index }}.</span>
          <span class="pp-desc">{{ step.description }}</span>
          <span :class="['pp-safety', step.safety.level]">{{ safetyLabel(step.safety.level) }}</span>
          <span class="pp-complexity">{{ '·'.repeat(step.complexity) }}</span>
        </div>
      </div>
      
      <div class="pp-meta">
        共 {{ plan.steps.length }} 步 · 预计 {{ plan.estimatedDuration }}
      </div>
      
      <div v-if="intent.missingInfo.length > 0" class="pp-missing">
        缺少信息:
        <ul>
          <li v-for="info in intent.missingInfo" :key="info">{{ info }}</li>
        </ul>
        <input v-model="userInput" placeholder="补充信息..." />
      </div>
      
      <div class="pp-actions">
        <button @click="$emit('cancel')">取消</button>
        <button @click="$emit('modify', userInput)">修改计划</button>
        <button class="btn-primary" @click="$emit('confirm')">确认执行</button>
      </div>
    </div>
  </div>
```

---

## Phase 9: 布局集成 (3 个文件修改, 2h)

### Task 9.1 -- App.vue 布局调整

**修改**: `packages/web/src/App.vue`

```
新布局结构:

<div class="app-container">
  <aside class="sidebar">
    <div class="sidebar-header">
      <h2 class="app-title">AI 编程助手</h2>
    </div>
    <FileTree />
    <TopicPanel />          <!-- 新增: 替换或与 SessionList 并列 -->
    <SessionList />
  </aside>
  <main class="main-area">
    <StatusBar />
    <TopicTabs />           <!-- 新增: 话题标签栏 -->
    <ExecutionPanel />      <!-- 新增: 执行状态面板 -->
    <ContextHintBar />      <!-- 新增: 上下文提示 -->
    <ChatPanel ref="chatPanelRef" />
  </main>
  <SettingsPanel v-if="settingsStore.isOpen" @close="settingsStore.closeSettings" />
  
  <!-- 全局弹窗 -->
  <ConfirmDialog />         <!-- 新增 -->
  <PlanPreview />           <!-- 新增 -->
</div>
```

### Task 9.2 -- ChatPanel 调整

**修改**: `packages/web/src/components/ChatPanel.vue`

```
1. 在 messages-container 内部, MessageBubble 循环前插入 ContextHintBar:

   <div class="messages-container" ref="messagesEl">
     <ContextHintBar :hint="currentContextHint" />
     <div v-if="chatStore.messages.length === 0" class="empty-state"> ... </div>
     <MessageBubble v-for="msg in chatStore.messages" :key="msg.id" :message="msg" />
   </div>

2. 新增状态:
   const currentContextHint = ref(null)

3. 在 WS 事件处理中 (useAgent.ts 或 ChatPanel 内), 捕获 context_hint 事件:
   case 'context_hint':
     currentContextHint.value = msg.hint;
     break;
```

### Task 9.3 -- useAgent composable 扩展

**修改**: `packages/web/src/composables/useAgent.ts`

```
在 sendMessage 方法中, 处理新的 WS 事件类型:

  case 'context_hint':
    // 更新上下文提示
    contextHint.value = msg.hint;
    break;
  
  case 'confirm_required':
    // 触发确认弹窗
    confirmStep.value = msg;
    break;
  
  case 'step_started':
  case 'step_completed':
  case 'step_failed':
    // 更新执行进度
    updateStepStatus(msg.stepIndex, msg.type);
    break;
  
  case 'execution_suggestion':
    // 显示追问建议
    suggestion.value = msg.message;
    break;
```

---

## 任务依赖关系

```
Phase 0 (基础设施)
  ↓
Phase 1 (上下文管理层) ────────────────┐
  ↓                                    │
Phase 2 (任务规划层)                   │
  ↓          ↓                         │
Phase 3 (AgentLoop 改造)  Phase 6 (设置面板)
  ↓                                    │
Phase 4 (WS 协议)                      │
  ↓                                    ↓
Phase 5 (后端端点)  Phase 7 (上下文 UI 组件)
                        ↓
                   Phase 8 (执行 UI 组件)
                        ↓
                   Phase 9 (布局集成)
```

可并行执行的 Phase 对:
- Phase 1 + Phase 2 (都是纯 core 包, 无耦合)
- Phase 6 可与 Phase 1-3 并行 (前后端独立)
- Phase 7 + Phase 8 可在 Phase 5 完成后并行

---

## 测试验证清单

| # | 测试场景 | 预期结果 |
|---|----------|----------|
| 1 | 单话题连续 5 轮对话 | 所有轮次属于同一话题, LLM 能引用第 1 轮信息 |
| 2 | 3 话题交错 6 轮对话 | 每个话题独立分组, 切换话题时上下文不混淆 |
| 3 | 第 5 轮依赖第 2 轮回答 | ContextComposer 从 L3 检索到第 2 轮内容注入 |
| 4 | 50 轮+ 长对话 | 早期话题自动摘要, token 不超限 |
| 5 | 直接干模式 + 安全操作 | 读写文件自动执行, 删除操作弹出确认 |
| 6 | 计划模式 | 展示完整计划, 用户确认后才开始执行 |
| 7 | 执行中断 | 用户点击中止, 当前步骤完成后停止 |
| 8 | 执行后追问 | 目标未达成时自动推送 "是否继续优化?" |
| 9 | 危险操作确认 | 删除系统文件时 ConfirmDialog 弹出, 不可跳过 |
| 10 | 设置面板切换执行模式 | 切换后 Agent 行为立即改变 |
