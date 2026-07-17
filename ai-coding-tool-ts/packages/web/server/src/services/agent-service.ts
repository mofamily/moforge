import { EventEmitter } from "events";
import type { WSMessage } from "../types/index.js";

/** 以下均为核心包（@ai-tool/core）按需懒加载的模块引用，避免服务端启动即强依赖。 */
let AgentLoop: any = null;
let createProviderFn: any = null;
let ToolRegistry: any = null;
let ContextComposer: any = null;
let MemoryRetriever: any = null;
let ThreadManager: any = null;
let TopicDetector: any = null;
let PostProcessor: any = null;
let IntentAnalyzer: any = null;
let TaskPlanner: any = null;
let AutoConfirmGate: any = null;
let Evaluator: any = null;
let RagService: any = null;
let OpenAIEmbeddingProvider: any = null;
let configStore: any = null;
let LLM_PROVIDERS: any = null;
let getSessionManagerFn: any = null;
let bashTool: any = null;

/**
 * 懒加载核心包（@ai-tool/core）并缓存其导出。
 *
 * 在服务首次需要时才 import，降低启动耦合；已加载过则直接返回。
 */
async function loadCore() {
  if (AgentLoop) return;
  const core = await import("@ai-tool/core");
  AgentLoop = core.AgentLoop;
  createProviderFn = core.createProvider;
  ToolRegistry = core.ToolRegistry;
  RagService = core.RagService;
  OpenAIEmbeddingProvider = core.OpenAIEmbeddingProvider;
  configStore = core.configStore;
  LLM_PROVIDERS = core.LLM_PROVIDERS;
  getSessionManagerFn = core.getSessionManager;
  bashTool = core.bashTool;
  ContextComposer = (core as any).ContextComposer;
  MemoryRetriever = (core as any).MemoryRetriever;
  ThreadManager = (core as any).ThreadManager;
  TopicDetector = (core as any).TopicDetector;
  PostProcessor = (core as any).PostProcessor;
  IntentAnalyzer = (core as any).IntentAnalyzer;
  TaskPlanner = (core as any).TaskPlanner;
  AutoConfirmGate = (core as any).AutoConfirmGate;
  Evaluator = (core as any).Evaluator;
}

/**
 * 余弦相似度：两向量夹角余弦，范围 [-1, 1]，越接近 1 越相似。
 * 用于 P1-5 语义搜索对消息向量与查询向量排序。
 */
export function cosineSimilarity(a: number[], b: number[]): number {
  if (!a?.length || !b?.length || a.length !== b.length) return 0;
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  if (na === 0 || nb === 0) return 0;
  return dot / (Math.sqrt(na) * Math.sqrt(nb));
}

/** context_info 事件的元数据（来自 core ContextComposer.compose().metadata）。 */
export interface ContextInfoMeta {
  /** 语义化 token 拆解（recentMessages/memoryTurns/systemPrompt/topicSummaries/total…） */
  tokenBreakdown?: Record<string, number>;
  /** 本次召回的历史轮次 id 列表 */
  turnsRetrieved?: number[];
  /** 本次引用到的话题 id 列表 */
  topicsReferenced?: string[];
}

/**
 * 将 core 的 context_info 元数据映射为前端用量面板的 token 分类（P2-7）。
 *
 * 把「近期对话 / 检索召回 / 系统&话题 / 合计」四类 token 拆解并附带召回轮次与话题，
 * 单个函数被 executePlan 与经典 run 两个分支共用，避免重复与漂移。
 */
export function mapContextUsage(meta: ContextInfoMeta) {
  const tb = meta.tokenBreakdown || {};
  return {
    historyTokens: tb.recentMessages || 0,
    retrievedTokens: tb.memoryTurns || 0,
    contextTokens: (tb.systemPrompt || 0) + (tb.topicSummaries || 0),
    totalTokens: tb.total || 0,
    retrievedTurns: (meta.turnsRetrieved?.length) || 0,
    topics: meta.topicsReferenced || [],
  };
}

/**
 * 将 core 的 context_info 元数据映射为前端「已引用 X 轮历史」提示（P1-4 / P2-7）。
 */
export function mapContextHint(meta: ContextInfoMeta) {
  const n = (meta.turnsRetrieved?.length) || 0;
  return {
    label: `已引用 ${n} 轮历史`,
    topics: meta.topicsReferenced || [],
    turnCount: n,
    keyFactCount: 0,
  };
}

/** 持久化到会话中的一条消息（含工具调用与结果），是 Agent 与对话历史的统一载体。 */
export interface StoredMessage {
  /** 消息唯一 ID */
  id: string;
  /** 角色：用户 / 助手 / 系统 / 工具 */
  role: "user" | "assistant" | "system" | "tool";
  /** 文本内容 */
  content: string;
  /** 助手消息附带的工具调用（OpenAI 格式） */
  toolCalls?: { id: string; function: { name: string; arguments: string } }[];
  /** 工具执行结果列表，按步骤关联 */
  toolResults?: {
    toolCallId?: string;
    name: string;
    result: { success: boolean; output?: string; error?: string };
    stepId?: string;
    stepTitle?: string;
    stepIndex?: number;
  }[];
  /** 时间戳（毫秒） */
  timestamp: number;
}

/**
 * 生成配置的缓存键：仅取会影响 Provider 实例的字段
 * （providerId/model/baseURL/两类自动确认开关），配置变了才重建 Agent。
 *
 * @param config 运行配置
 * @returns 用于 Map 缓存的字符串键
 */
function makeConfigKey(config: {
  providerId: string;
  apiKey: string;
  model: string;
  baseURL: string;
  execution?: {
    autoConfirmSafe?: boolean;
    autoConfirmDestructive?: boolean;
  };
}): string {
  return `${config.providerId}|${config.model}|${config.baseURL}|${config.execution?.autoConfirmSafe ? 1 : 0}|${config.execution?.autoConfirmDestructive ? 1 : 0}`;
}

/**
 * 判断是否为「纯知识问答」（只有提问/了解意图，无动作意图）。
 *
 * 纯知识问答不需要进入任务规划（plan）流程，按经典对话模式直接运行即可，
 * 既能省去无意义的步骤编排，也避免把简单问答误判成需要多步执行的任务。
 *
 * @param message 用户消息（字符串或多模态内容块数组）
 * @returns 是否纯知识问答
 */
function isPureKnowledgeQuery(message: string | any[]): boolean {
  const text = typeof message === 'string' ? message : message.map((b: any) => b.type === 'text' ? b.text : '').join(' ');
  const knowledgePatterns = [
    /^你知道/, /^你了解/, /^你懂/, /^你会/, /^你听说过/,
    /什么是/, /是什么/, /介绍一下/, /解释一下/,
    /能跟我说说/, /讲讲/, /讲一下/,
    /do you know/i, /what is/i, /tell me about/i, /explain/i,
  ];
  const actionPatterns = [
    /创建/, /新建/, /生成/, /编写/, /写(一个|个)/, /添加/, /修改/, /删除/, /移除/,
    /帮我/, /给我/, /做一个/, /实现/,
    /运行/, /执行/, /启动/, /安装/,
    /查看/, /读取/, /找到/, /搜索/,
    /create/i, /build/i, /write/i, /implement/i, /run/i, /install/i,
    /fix/i, /debug/i, /refactor/i,
  ];

  const hasKnowledge = knowledgePatterns.some((p) => p.test(text));
  const hasAction = actionPatterns.some((p) => p.test(text));

  return hasKnowledge && !hasAction;
}

// 是否包含“动作意图”（创建/修改/运行/帮我…）。无动作意图的纯聊天/提问不进入 plan 模式，
// 直接运行，缓解“一步卡三步”体感。
/**
 * 判断消息是否包含「动作意图」（创建/修改/运行/部署/查看…等需要落地操作的诉求）。
 *
 * 用于决定走 plan 模式还是经典模式：仅当存在动作意图时才编排任务计划，
 * 否则直接对话式执行，避免对简单/纯咨询类请求做过度规划。
 *
 * @param message 用户消息（字符串或多模态内容块数组）
 * @returns 是否包含动作意图
 */
function hasActionIntent(message: string | any[]): boolean {
  const text = typeof message === 'string' ? message : message.map((b: any) => b.type === 'text' ? b.text : '').join(' ');
  const actionPatterns = [
    /创建/, /新建/, /生成/, /编写/, /写(一个|个)/, /添加/, /修改/, /删除/, /移除/,
    /帮我/, /给我/, /做一个/, /实现/, /格式化/, /重构/,
    /运行/, /执行/, /启动/, /安装/, /部署/,
    /查看/, /读取/, /找到/, /搜索/, /检查/,
    /create/i, /build/i, /write/i, /implement/i, /run/i, /install/i,
    /fix/i, /debug/i, /refactor/i, /deploy/i,
  ];
  return actionPatterns.some((p) => p.test(text));
}

export class AgentService extends EventEmitter {
  /** 当前正在运行（活跃）的 Agent 实例，按 sessionId 索引。 */
  private activeAgents = new Map<string, any>();
  /** Provider 实例缓存，按 "providerId-model" 索引，避免重复创建。 */
  private providerCache = new Map<string, any>();
  /** 每个会话对应的 AgentLoop 实例（配置未变时复用）。 */
  private sessionAgents = new Map<string, any>();
  /** 每个会话最近一次使用的配置键，用于判断是否需要重建 Agent。 */
  private sessionConfigKeys = new Map<string, string>();
  /** 每个会话的对话线程管理器（记忆/上下文用）。 */
  private threadManagers = new Map<string, any>();
  /** 每个会话的上下文编排器实例。 */
  private contextComposers = new Map<string, any>();
  /** 全局 RAG 服务（语义检索），初始化失败时保持 null。 */
  private ragService: any = null;
  /** 全局 Embedding Provider，用于 RAG 向量化。 */
  private embeddingProvider: any = null;
  /** 是否已初始化（RAG 等只初始化一次）。 */
  private initialized_ = false;
  /** 待用户确认的工具审批：confirmId -> resolve + sessionId。 */
  private pendingConfirmations = new Map<string, { resolve: (approved: boolean) => void; sessionId: string }>();
  /** 待用户确认的任务计划：sessionId -> resolve。 */
  private pendingPlanConfirmations = new Map<string, { resolve: (approved: boolean) => void }>();
  /** 会话管理器（延迟从 core 取得）。 */
  private sessionManager: any = null;
  /** 每个会话的任务步骤状态缓存：sessionId -> (stepId -> 状态/详情/结果)。 */
  private sessionSteps = new Map<string, Map<string, { status: string; detail?: string; result?: string }>>();
  /** 每个会话的任务意图（目标/风险等级）。 */
  private sessionIntents = new Map<string, { goal: string; riskLevel: string }>();
  /** 每个会话当前正在执行的步骤指针（用于把事件/工具结果关联到步骤）。 */
  private sessionCurrentStep = new Map<string, { planId?: string; stepId: string; stepIndex: number; stepTitle: string }>();
  /** 每个会话的步骤标题表：sessionId -> (stepId -> title)。 */
  private sessionStepTitles = new Map<string, Map<string, string>>();

  /** 延迟获取会话管理器（core 懒加载后才可用）。 */
  private getSessionMgr(): any {
    if (!this.sessionManager && getSessionManagerFn) {
      this.sessionManager = getSessionManagerFn();
    }
    return this.sessionManager;
  }

  /**
   * 读取会话历史消息并规整为 StoredMessage 列表。
   *
   * @param sessionId 会话 ID
   * @returns 历史消息数组（无会话管理器时返回空数组）
   */
  async getMessages(sessionId: string): Promise<StoredMessage[]> {
    await loadCore();
    const mgr = this.getSessionMgr();
    if (mgr) {
      const raw = mgr.loadSession(sessionId);
      return raw.map((m: any) => ({
        id: m.id || crypto.randomUUID(),
        role: m.role as StoredMessage['role'],
        content: typeof m.content === 'string' ? m.content : JSON.stringify(m.content || ''),
        toolCalls: m.tool_calls || undefined,
        toolResults: m.toolResults || undefined,
        timestamp: m.timestamp || Date.now(),
      }));
    }
    return [];
  }

  /**
   * 语义搜索当前会话的历史消息（P1-5 聊天记录语义搜索后端）。
   *
   * 用 Embedding Provider 将每条用户/助手消息与查询向量化，按余弦相似度排序返回
   * top-k。无 Embedding 能力（RAG 初始化失败）时降级为空结果，由前端回退关键词匹配。
   *
   * @param sessionId 会话 ID
   * @param q 查询文本
   * @param limit 返回条数上限
   * @returns 命中消息（含相似度分数与预览）
   */
  async semanticSearchMessages(
    sessionId: string,
    q: string,
    limit = 10,
  ): Promise<{ results: Array<{ id: string; role: string; content: string; score: number; preview: string }>; degraded: boolean }> {
    await this.initialize();
    const mgr = this.getSessionMgr();
    const empty = { results: [] as Array<{ id: string; role: string; content: string; score: number; preview: string }>, degraded: false };
    if (!mgr) return empty;
    const raw = mgr.loadSession(sessionId);
    const messages = (raw || [])
      .filter((m: any) => (m.role === "user" || m.role === "assistant") && typeof m.content === "string" && m.content.trim().length > 0);
    if (messages.length === 0) return empty;

    // 无 embedding 能力：降级为关键词匹配，并显式标记 degraded 让前端提示「语义检索未启用」
    if (!this.embeddingProvider) {
      const lower = q.toLowerCase();
      const results = messages
        .filter((m: any) => m.content.toLowerCase().includes(lower))
        .slice(0, limit)
        .map((m: any) => ({
          id: m.id,
          role: m.role,
          content: m.content,
          score: 0,
          preview: m.content.slice(0, 40),
        }));
      return { results, degraded: true };
    }

    try {
      const [queryEmb, ...msgEmbs] = await Promise.all([
        this.embeddingProvider.embed([q]),
        ...messages.map((m: any) => this.embeddingProvider.embed([m.content]).catch(() => null)),
      ]);
      const queryVec = queryEmb?.[0];
      if (!queryVec) return { results: [], degraded: false };
      const results = messages
        .map((m: any, idx: number) => ({ m, emb: msgEmbs[idx]?.[0] || null }))
        .filter((x: any) => x.emb)
        .map((x: any) => ({
          id: x.m.id,
          role: x.m.role,
          content: x.m.content,
          score: cosineSimilarity(queryVec, x.emb),
          preview: x.m.content.slice(0, 40),
        }))
        .sort((a: any, b: any) => b.score - a.score)
        .slice(0, limit);
      return { results, degraded: false };
    } catch {
      return { results: [], degraded: false };
    }
  }

  /** 向会话追加一条消息并持久化（标题/项目路径缺失时回退到消息自身）。 */
  private addMessage(sessionId: string, msg: StoredMessage) {
    const mgr = this.getSessionMgr();
    if (mgr) {
      const existing = mgr.getSessionMeta(sessionId);
      const messages = [...mgr.loadSession(sessionId), msg];
      mgr.saveSession(
        sessionId,
        existing?.name || msg.id,
        messages,
        existing?.projectPath || "",
        existing?.model || "",
      );
    }
  }

  /**
   * 初始化 RAG 与 Embedding（仅一次）。
   *
   * 从配置读取激活 Provider 的 baseURL/key 作为 Embedding 凭据。失败安全：
   * RAG 初始化失败不阻断主流程，ragService 保持 null，后续语义检索降级为空。
   *
   * @param workspacePath 工作区路径，缺省 "/workspace"
   */
  async initialize(workspacePath?: string) {
    if (this.initialized_) return;
    await loadCore();
    if (RagService && OpenAIEmbeddingProvider) {
      try {
        let embBaseURL = "https://api.deepseek.com/v1";
        let embApiKey = "";
        let embProviderName = "";
        if (configStore) {
          try {
            const cfg = await configStore.load();
            if (cfg?.providers && cfg?.activeProvider) {
              const activeProvider = cfg.providers.find((p: any) => p.id === cfg.activeProvider) || cfg.providers[0];
              if (activeProvider) {
                embBaseURL = activeProvider.baseURL || embBaseURL;
                embApiKey = activeProvider.apiKey || "";
                embProviderName = cfg.activeProvider;
              }
            }
          } catch { /* use defaults */ }
        }
        this.embeddingProvider = new OpenAIEmbeddingProvider(
          embBaseURL,
          embApiKey,
          undefined,
          embProviderName,
        );
        this.ragService = new RagService({
          workspacePath: workspacePath || "/workspace",
          embeddingProvider: this.embeddingProvider,
        });
        await this.ragService.initialize();
      } catch { /* RAG init failure is non-fatal */ }
    }
    this.initialized_ = true;
  }

  /**
   * 清理会话的全部运行时状态。
   *
   * 包括 Agent 实例、缓存、待确认、任务步骤/意图等，并解除会话管理器中的会话。
   * 待确认（工具/计划）的 Promise 会被 resolve(false) 以免悬挂。
   *
   * @param sessionId 会话 ID
   */
  clearSession(sessionId: string) {
    this.sessionAgents.delete(sessionId);
    this.sessionConfigKeys.delete(sessionId);
    this.threadManagers.delete(sessionId);
    this.contextComposers.delete(sessionId);
    for (const [confirmId, entry] of this.pendingConfirmations) {
      if (entry.sessionId === sessionId) {
        entry.resolve(false);
        this.pendingConfirmations.delete(confirmId);
      }
    }
    const planEntry = this.pendingPlanConfirmations.get(sessionId);
    if (planEntry) {
      planEntry.resolve(false);
      this.pendingPlanConfirmations.delete(sessionId);
    }
    const mgr = this.getSessionMgr();
    if (mgr) {
      mgr.deleteSession(sessionId);
    }
  }

  /** 处理用户对工具执行的确认结果（approved 决定工具是否放行）。 */
  confirmApproval(confirmId: string, approved: boolean): void {
    const entry = this.pendingConfirmations.get(confirmId);
    if (entry) {
      this.pendingConfirmations.delete(confirmId);
      entry.resolve(approved);
    }
  }

  /** 处理用户对任务计划的确认结果（approved 决定计划是否继续执行）。 */
  approvePlan(sessionId: string, approved: boolean): void {
    const entry = this.pendingPlanConfirmations.get(sessionId);
    if (entry) {
      this.pendingPlanConfirmations.delete(sessionId);
      entry.resolve(approved);
    }
  }

  /**
   * 获取（或创建）会话的上下文编排器。
   *
   * 依赖 RAG/ThreadManager/MemoryRetriever/ContextComposer 任一缺失则返回 null，
   * 此时 Agent 退化为无记忆增强模式，不阻断执行。
   *
   * @param sessionId 会话 ID
   * @param provider LLM Provider 实例
   * @returns 上下文编排器，或 null
   */
  private async getOrCreateContextComposer(sessionId: string, provider: any): Promise<any> {
    if (this.contextComposers.has(sessionId)) {
      return this.contextComposers.get(sessionId);
    }

    if (!this.ragService || !ThreadManager || !MemoryRetriever || !ContextComposer) {
      return null;
    }

    let threadMgr = this.threadManagers.get(sessionId);
    if (!threadMgr) {
      threadMgr = new ThreadManager();
      this.threadManagers.set(sessionId, threadMgr);
    }

    const memoryRet = new MemoryRetriever(this.ragService);

    const composer = new ContextComposer(memoryRet, threadMgr, provider);
    this.contextComposers.set(sessionId, composer);

    return composer;
  }

  /**
   * 获取（或创建）会话的后处理器（基于 RAG 做结果后处理）。
   *
   * 依赖缺失时返回 null（降级为无后处理），不阻断主流程。
   *
   * @param sessionId 会话 ID
   * @returns 后处理器，或 null
   */
  private async getOrCreatePostProcessor(sessionId: string): Promise<any> {
    if (!this.ragService || !ThreadManager || !PostProcessor) return null;

    let threadMgr = this.threadManagers.get(sessionId);
    if (!threadMgr) {
      threadMgr = new ThreadManager();
      this.threadManagers.set(sessionId, threadMgr);
    }

    return new PostProcessor(this.ragService, threadMgr);
  }

  /**
   * 启动一个 Agent 会话并驱动其执行（异步，通过 emit("agentEvent") 推送进度）。
   *
   * 执行流程：校验 API Key → 复用/创建 AgentLoop（含工具注册与历史加载）
   * → 判断是否走 plan 模式（#28）→ 执行并转发事件 → 收尾持久化。
   *
   * @param sessionId 会话 ID
   * @param message 用户消息（纯文本或多模态内容块）
   * @param config 运行配置（Provider/模型/路径/执行策略等）
   */
  async runAgent(
    sessionId: string,
    message: string | { type: string; text?: string; image_url?: { url: string } }[],
    config: {
      providerId: string;
      apiKey: string;
      model: string;
      baseURL: string;
      maxTurns: number;
      toolTimeout: number;
      projectPath?: string;
      execution?: {
        autoConfirmSafe?: boolean;
        autoConfirmDestructive?: boolean;
      };
    }
  ): Promise<void> {
    await loadCore();

    // 工作区路径以「会话登记的 projectPath」为准（用户打开/初始化工作区时由后端登记到
    // session 元信息），其次取前端本次请求携带的 projectPath，最后回退 /workspace。
    // 彻底避免「前端传空/失配 → agent 跑到 /tmp 临时工作区、与界面展示的工作区不一致」的问题。
    const mgr = this.getSessionMgr();
    const sessionProjectPath = mgr?.getSessionMeta(sessionId)?.projectPath?.trim();
    const projectPath = sessionProjectPath || config.projectPath?.trim() || "/workspace";

    // 【#27 缺 API Key 早返回】
    // 没有 Key 时若继续，代码会用 "placeholder" 兜底创建 Provider，导致一连串莫名 401，
    // 用户体验极差。因此在此提前拦截，发出清晰可操作的中文提示后直接返回，绝不进入执行。
    if (!config.apiKey || config.apiKey.trim() === "") {
      const tip = "⚠️ 尚未配置 API Key，无法调用大模型。请先在设置面板填写 API Key 后重试。";
      this.emit("agentEvent", sessionId, { type: "error", content: tip } as any);
      this.addMessage(sessionId, {
        id: crypto.randomUUID(),
        role: "system",
        content: tip,
        timestamp: Date.now(),
      });
      return;
    }

    const configKey = makeConfigKey(config);
    const cachedKey = this.sessionConfigKeys.get(sessionId);
    let agent = this.sessionAgents.get(sessionId);

    if (agent && cachedKey !== configKey) {
      agent = null;
      this.sessionAgents.delete(sessionId);
      this.contextComposers.delete(sessionId);
    }

    if (!agent) {
      const cacheKey = `${config.providerId}-${config.model}`;
      let provider = this.providerCache.get(cacheKey);
      if (!provider) {
        provider = createProviderFn(
          config.providerId,
          config.apiKey || "placeholder",
          config.model,
          config.baseURL
        );
        this.providerCache.set(cacheKey, provider);
      }

      const registry = new ToolRegistry();

      // 注册基础工具
      const { createFileTools, createSearchTools, createGitTools, createWebTools } = await import("@ai-tool/core");
      const { createProcessTools, createProjectTools } = await import("@ai-tool/core");
      const { createGitExtendedTools } = await import("@ai-tool/core");
      const { createTaskTools } = await import("@ai-tool/core");
      const { createEnvCheckTool, previewTool } = await import("@ai-tool/core");
      const { createCodeGenTools } = await import("@ai-tool/core");
      registry.registerAll(createFileTools());
      registry.registerAll(createSearchTools());
      registry.registerAll(createGitTools());
      registry.registerAll(createWebTools());
      registry.registerAll(createProcessTools());
      registry.registerAll(createProjectTools());
      registry.registerAll(createGitExtendedTools());
      registry.registerAll(createTaskTools());
      registry.registerAll(createEnvCheckTool());
      registry.register(previewTool);
      registry.registerAll(createCodeGenTools());
      if (bashTool) {
        registry.register(bashTool);
      }
      const composer = await this.getOrCreateContextComposer(sessionId, provider);
      const postProcessor = await this.getOrCreatePostProcessor(sessionId);

      const approvalFn = (confirmMessage: string): Promise<boolean> => {
        return new Promise((resolve) => {
          // 从确认消息中提取工具名，格式: "即将执行 <toolName> ..."
          const toolMatch = confirmMessage.match(/即将执行\s+([a-zA-Z_][a-zA-Z0-9_]*)/);
          const toolName = toolMatch ? toolMatch[1] : '';
          const toolObj = registry.get(toolName);
          const riskLevel = toolObj?.riskLevel || 'moderate';
          const autoConfirmSafe = config.execution?.autoConfirmSafe !== false;
          const autoConfirmDestructive = config.execution?.autoConfirmDestructive === true;

          if ((riskLevel === 'safe' || riskLevel === 'moderate') && autoConfirmSafe) {
            this.emit("agentEvent", sessionId, {
              type: "text",
              content: `已自动批准工具执行: ${toolName || '未知工具'}。`,
            } as WSMessage);
            resolve(true);
            return;
          }

          if (riskLevel === 'dangerous' && autoConfirmDestructive) {
            this.emit("agentEvent", sessionId, {
              type: "text",
              content: `已自动批准高风险工具执行: ${toolName || '未知工具'}。`,
            } as WSMessage);
            resolve(true);
            return;
          }

          const confirmId = crypto.randomUUID();
          this.pendingConfirmations.set(confirmId, { resolve, sessionId });

          this.emit("agentEvent", sessionId, {
            type: "confirm_required",
            confirmId,
            message: confirmMessage,
            toolName,
            riskLevel,
          } as any);

          this.emit("agentEvent", sessionId, {
            type: "text",
            content: `需要你确认后继续执行: ${confirmMessage}`,
          } as WSMessage);
        });
      };

      agent = new AgentLoop({
        provider,
        toolRegistry: registry,
        model: config.model,
        maxTurns: config.maxTurns || 30,
        toolTimeout: (config.toolTimeout || 120) * 1000,
        workspacePath: projectPath,
        requestApproval: approvalFn,
        contextComposer: composer,
        postProcessor,
        ragService: this.ragService,
        sessionId,
      });

      // 加载历史对话消息到 Agent 上下文中
      try {
        const mgr = this.getSessionMgr();
        if (mgr) {
          const rawMessages = mgr.loadSession(sessionId);
          if (rawMessages && rawMessages.length > 0) {
            const history: any[] = [];
            for (const m of rawMessages) {
              if (m.role === 'system') continue;
              const msg: any = {
                role: m.role,
                content: typeof m.content === 'string' ? m.content : m.content,
              };
              if (m.tool_calls) msg.tool_calls = m.tool_calls;
              history.push(msg);
              // 将工具结果转换为 context 中的 tool 消息
              if (m.role === 'assistant' && m.toolResults && m.toolResults.length > 0) {
                for (const tr of m.toolResults) {
                  if (tr.toolCallId) {
                    history.push({
                      role: 'tool' as const,
                      content: typeof tr.result?.output === 'string' ? tr.result.output : tr.result?.error || '',
                      tool_call_id: tr.toolCallId,
                    });
                  }
                }
              }
            }
            // 排除最后一条 user 消息（当前消息即将发送）
            while (history.length > 0 && history[history.length - 1].role === 'user') {
              history.pop();
            }
            if (history.length > 0) {
              agent.loadHistory(history);
            }
          }
        }
      } catch (err) {
        console.error(`[AgentService] 加载会话 ${sessionId} 历史消息失败:`, err);
      }

      this.sessionAgents.set(sessionId, agent);
      this.sessionConfigKeys.set(sessionId, configKey);
    }

    this.activeAgents.set(sessionId, agent);

    const cacheKey = `${config.providerId}-${config.model}`;
    const provider = this.providerCache.get(cacheKey);

    const messageText = typeof message === 'string' ? message : message.find((b: any) => b.type === 'text')?.text || '';
    this.addMessage(sessionId, {
      id: crypto.randomUUID(),
      role: "user",
      content: messageText,
      timestamp: Date.now(),
    });

    const assistantId = crypto.randomUUID();
    const assistantMsg: StoredMessage = {
      id: assistantId,
      role: "assistant",
      content: "",
      timestamp: Date.now(),
    };
    this.addMessage(sessionId, assistantMsg);

    // Determine execution mode: plan-based or classic
    let plan: any = null;
    let rawPlan: any = null;
    let useExecutePlan = false;
    // 提升作用域，供下方 agent.run / agent.executePlan 分支判断「简单任务」并补发 task_simple 事件
    let shouldExecute = false;
    let needsPlan = false;
    let isSimpleTask = false;

    // 【P1-1 简单/复杂任务分流 + #28 跳过 plan】
    // 三维决策（替代原先「纯知识问答 + 动作意图」的粗糙二分）：
    //  - 维度1（是否执行）：hasActionIntent(message) 决定是否让 Agent 用工具执行（否则纯 LLM 问答）。
    //  - 维度2（是否规划）：IntentAnalyzer.requiresPlan（LLM 判复杂度）决定是否先拆多步 plan。
    // 组合：
    //   - 纯知识问答 / 闲聊        → 不执行不建 plan，走经典 LLM 答；
    //   - 有动作 + 简单任务(requiresPlan=false) → 不建 plan，直接 agent.run 执行（缓解「一步卡三步」）；
    //   - 有动作 + 复杂任务(requiresPlan=true)  → 建多步 plan，走 executePlan（P1-2 嵌套步骤已生成）。
    if (IntentAnalyzer && TaskPlanner && provider) {
      try {
        const analyzer = new IntentAnalyzer(provider);
        const intent = await analyzer.analyze(message);
        this.sessionIntents.set(sessionId, {
          goal: intent.goal || message,
          riskLevel: intent.scope?.riskLevel || 'medium',
        });

        shouldExecute = hasActionIntent(message); // 维度1
        needsPlan = !!intent.requiresPlan;         // 维度2

        if (shouldExecute && needsPlan) {
          const planner = new TaskPlanner(provider);
          rawPlan = await planner.plan(intent);
          if (rawPlan && rawPlan.steps && rawPlan.steps.length > 0) {
            // Convert planner TaskStep[] to PlanStep[] for AgentLoop（保留嵌套元数据）
            plan = {
              id: rawPlan.id,
              totalComplexity: rawPlan.totalComplexity,
              estimatedDuration: rawPlan.estimatedDuration,
              steps: rawPlan.steps.map((s: any) => ({
                id: s.id,
                index: s.index,
                description: s.description,
                expectedOutcome: s.description,
                safety: (s.safety?.level === 'safe' ? 'safe' : s.safety?.level === 'danger' ? 'dangerous' : 'risky') as any,
                complexity: ((c: number) => c <= 3 ? 'simple' : c <= 7 ? 'moderate' : 'complex')(s.complexity ?? 3) as any,
                dependencies: (s.dependencies || []).map((d: number) => {
                  const depStep = rawPlan.steps.find((ds: any) => ds.index === d)
                    || rawPlan.steps[d - 1];
                  return depStep?.id || `step-${d}`;
                }),
                status: 'pending',
                parentStepId: s.parentStepId ?? null, // P1-2 嵌套
                depth: s.depth ?? 0,
                path: s.path ?? '',
              })),
            };
            useExecutePlan = true;

            // 立即保存计划到数据库（确认前已持久化，历史对话可展示）
            try {
              const mgr = this.getSessionMgr();
              if (mgr) {
                mgr.saveTaskPlan({
                  id: rawPlan.id,
                  sessionId,
                  userMessage: messageText,
                  goal: this.sessionIntents.get(sessionId)?.goal || messageText,
                  scope: 'auto',
                  constraints: intent.constraints || [],
                  stepsCount: rawPlan.steps.length,
                  status: 'pending',
                  startedAt: new Date().toISOString(),
                });
                mgr.saveTaskSteps(rawPlan.id, rawPlan.steps.map((s: any) => ({
                  id: s.id,
                  index: s.index,
                  title: s.description,
                  description: s.expectedOutcome || s.description,
                  status: 'pending',
                  safety: (s.safety?.level || 'safe'),
                  complexity: (s.complexity && s.complexity <= 3 ? 'simple' : s.complexity <= 7 ? 'moderate' : 'complex'),
                  dependencies: (s.dependencies || []).map((d: number) => `step-${d}`),
                  parentStepId: s.parentStepId ?? null, // P1-2 嵌套
                  depth: s.depth ?? 0,
                  path: s.path ?? '',
                })));
              }
            } catch (e) {
              console.error('[AgentService] 保存计划到数据库失败:', e);
            }
          }
        }
        // 有动作但简单任务（needsPlan=false）或纯问答（shouldExecute=false）：
        // useExecutePlan 保持 false，后续走经典 agent.run（带工具）或纯 LLM 答，不建 plan。
        isSimpleTask = shouldExecute && !needsPlan;
      } catch { /* task planning is optional */ }
    }

    try {
      if (useExecutePlan && plan) {
        // Use AutoConfirmGate to determine which steps need user confirmation
        let gateResult: { confirmed: any[]; pending: any[] };
        try {
          if (AutoConfirmGate) {
            const gate = new AutoConfirmGate({
              mode: 'direct',
              autoConfirm: {
                safeOperations: true,
                destructiveOperations: false,
                complexityThreshold: 5,
              },
              interrupt: { enabled: true, atAnyStep: true },
              evaluate: { autoSuggest: false, maxIterations: 3 },
            });
            gateResult = gate.checkAll(rawPlan.steps);
          } else {
            gateResult = { confirmed: rawPlan.steps, pending: [] };
          }
        } catch {
          gateResult = { confirmed: rawPlan.steps, pending: [] };
        }

        const needsConfirm = gateResult.pending.length > 0;

        if (needsConfirm) {
          // Mark pending steps as requiring confirmation
          for (const p of gateResult.pending) {
            p.requiresConfirm = true;
          }

          // Store promise BEFORE emitting to prevent theoretical race
          const confirmPromise = new Promise<boolean>((resolve) => {
            this.pendingPlanConfirmations.set(sessionId, { resolve });
          });

          this.emit("agentEvent", sessionId, {
            type: "task_plan_confirm",
            planId: plan.id,
            stepsCount: plan.steps.length,
            pendingCount: gateResult.pending.length,
            pendingSteps: gateResult.pending.map((s: any) => ({
              index: s.index,
              title: s.title || s.description || '',
              reason: s.safety?.reason || s.safety || '',
            })),
          } as any);

          const confirmed = await confirmPromise;

          if (!confirmed) {
            // 先发送文本消息让用户看到反馈
            this.emit("agentEvent", sessionId, {
              type: "text",
              content: "计划已被取消。您可以重新描述需求或提出其他问题，我会重新为您规划。",
            } as WSMessage);
            // 更新计划状态为已取消
            try {
              const mgr2 = this.getSessionMgr();
              if (mgr2) mgr2.updateTaskPlan(plan.id, { status: 'cancelled' });
            } catch {}
            this.emit("agentEvent", sessionId, {
              type: "task_done",
              planId: plan.id,
              status: "cancelled",
            } as any);
            this.addMessage(sessionId, {
              id: crypto.randomUUID(),
              role: "system",
              content: "计划已被用户取消",
              timestamp: Date.now(),
            });
            this.activeAgents.delete(sessionId);
            return;
          }
        }

        for await (const event of agent.executePlan(message, plan)) {
          if (event.type === "context_info") {
            const meta = (event as any).metadata || {};
            // core 的 tokenBreakdown 使用语义化 key（recentMessages/memoryTurns/systemPrompt/topicSummaries/total），
            // 通过 mapContextUsage / mapContextHint 映射为前端用量面板与「已引用 X 轮历史」提示
            this.emit("agentEvent", sessionId, {
              type: "context_hint",
              hint: mapContextHint(meta),
            } as WSMessage);
            // P2-7 上下文用量：把 token 拆解透传给前端用量面板
            this.emit("agentEvent", sessionId, {
              type: "context_usage",
              usage: mapContextUsage(meta),
            } as WSMessage);
            continue;
          }
          this.processAgentEvent(sessionId, event, assistantMsg);
        }
      } else {
        for await (const event of agent.run(message)) {
          if (event.type === "context_info") {
            const meta = (event as any).metadata || {};
            // core 的 tokenBreakdown 使用语义化 key（recentMessages/memoryTurns/systemPrompt/topicSummaries/total），
            // 通过 mapContextUsage / mapContextHint 映射为前端用量面板与「已引用 X 轮历史」提示
            this.emit("agentEvent", sessionId, {
              type: "context_hint",
              hint: mapContextHint(meta),
            } as WSMessage);
            // P2-7 上下文用量：把 token 拆解透传给前端用量面板
            this.emit("agentEvent", sessionId, {
              type: "context_usage",
              usage: mapContextUsage(meta),
            } as WSMessage);
            continue;
          }
          this.processAgentEvent(sessionId, event, assistantMsg);
        }
        // 简单任务（有动作 + 不建 plan）执行完成：补发 task_simple 事件，前端展示「简单任务·已完成」（修复空白面板）
        if (isSimpleTask) {
          this.emit("agentEvent", sessionId, { type: "task_simple", label: "简单任务已完成" } as any);
        }
      }
    } finally {
      const mgr = this.getSessionMgr();
      if (mgr) {
        mgr.updateMessage(sessionId, assistantMsg.id, assistantMsg.content, assistantMsg.toolResults);
      }
      this.activeAgents.delete(sessionId);
      const planEntry = this.pendingPlanConfirmations.get(sessionId);
      if (planEntry) {
        planEntry.resolve(false);
        this.pendingPlanConfirmations.delete(sessionId);
      }
    }
  }

  /**
   * 处理 Agent 产生的单个事件，转换为 WSMessage 并推送给客户端，
   * 同时把工具结果/步骤状态等持久化到会话管理器。
   *
   * @param sessionId 会话 ID
   * @param event Agent 原始事件
   * @param assistantMsg 当前助手消息（用于累积 text 内容与工具结果）
   */
  private processAgentEvent(sessionId: string, event: any, assistantMsg: StoredMessage): void {
    const wsMsg: WSMessage = {
      type: event.type as WSMessage["type"],
      content: event.content,
      toolName: event.toolName,
      toolCallId: event.toolCallId,
      riskLevel: event.riskLevel,
      requiresApproval: event.requiresApproval,
      params: event.params,
      result: event.result,
      message: event.message,
    };

    if (event.type === "text") {
      assistantMsg.content += event.content || "";
    } else if (event.type === "tool_end") {
      if (!assistantMsg.toolResults) assistantMsg.toolResults = [];
      const currentStep = this.sessionCurrentStep.get(sessionId);
      const result = event.result as any;
      const success = result?.success !== false;
      const output = typeof result?.output === "string"
        ? result.output
        : typeof result === "string"
          ? result
          : JSON.stringify(result);
      const errorText = typeof result?.error === "string" ? result.error : undefined;
      assistantMsg.toolResults.push({
        toolCallId: event.toolCallId,
        name: event.toolName || "",
        result: {
          success,
          output: success ? output : undefined,
          error: success ? undefined : (errorText || output),
        },
        stepId: currentStep?.stepId,
        stepTitle: currentStep?.stepTitle,
        stepIndex: currentStep?.stepIndex,
      });
      try {
        const mgr = this.getSessionMgr();
        if (mgr && currentStep?.stepId && currentStep?.planId) {
          const persistedToolCallId = event.toolCallId || crypto.randomUUID();
          mgr.batchInsertToolCalls([{
            id: persistedToolCallId,
            stepId: currentStep.stepId,
            planId: currentStep.planId,
            toolName: event.toolName || "",
            requestJson: JSON.stringify(event.params || {}),
            responseJson: JSON.stringify(event.result || {}),
            status: success ? "success" : "error",
            durationMs: 0,
          }]);

          const existingStep = (mgr.getTaskSteps(currentStep.planId) as any[]).find((s: any) => s.id === currentStep.stepId);
          const existingCalls = existingStep?.tool_calls_json ? JSON.parse(existingStep.tool_calls_json) : [];
          existingCalls.push({
            toolName: event.toolName || "",
            request: event.params || {},
            response: event.result || {},
            createdAt: new Date().toISOString(),
          });
          mgr.updateTaskStep(currentStep.stepId, {
            toolCallsJson: JSON.stringify(existingCalls),
          });
        }
      } catch { /* persistence is best-effort */ }
    }

    // Forward task events with full fidelity to the client
    if (event.type === "task_plan") {
      if (event.steps && event.steps.length > 0) {
        const titles = new Map<string, string>();
        for (const s of event.steps) {
          titles.set(s.id, s.title || s.description || '');
        }
        this.sessionStepTitles.set(sessionId, titles);
      }
      this.emit("agentEvent", sessionId, {
        type: "task_plan",
        planId: event.planId,
        steps: event.steps,
      } as any);
      try {
        const mgr = this.getSessionMgr();
        if (mgr && event.planId && event.steps) {
          // 计划已在生成时入库，此处仅更新为 running 状态
          mgr.updateTaskPlan(event.planId, {
            status: 'running',
            startedAt: new Date().toISOString(),
          });
          // 更新步骤状态
          for (const s of event.steps) {
            mgr.updateTaskStep(s.id, { status: 'pending' });
          }
        }
      } catch (e) { /* persistence is best-effort */ }

      // 发送 text 事件展示计划概要
      const planSummary = event.steps && event.steps.length > 0
        ? `任务计划 (共 ${event.steps.length} 步):\n${event.steps.map((s: any, i: number) => `  ${i + 1}. ${s.title || s.description}`).join("\n")}`
        : "开始执行任务计划";
      this.emit("agentEvent", sessionId, {
        type: "text",
        content: planSummary,
      } as WSMessage);

      return;
    }

    // #113 计划动态调整：转发 plan_resplit 给前端，并补全步骤标题表供后续 task_step 关联
    if (event.type === "plan_resplit") {
      if (event.steps && event.steps.length > 0) {
        const titles = new Map<string, string>();
        for (const s of event.steps) {
          titles.set(s.id, s.title || s.description || '');
        }
        const existing = this.sessionStepTitles.get(sessionId);
        if (existing) {
          for (const [id, t] of titles) existing.set(id, t);
        } else {
          this.sessionStepTitles.set(sessionId, titles);
        }
      }
      this.emit("agentEvent", sessionId, {
        type: "plan_resplit",
        planId: event.planId,
        steps: event.steps,
        reason: event.reason,
      } as any);
      return;
    }

    // task_plan_confirm is handled in runAgent() before executePlan — skip here to avoid duplicate
    if (event.type === "task_plan_confirm") {
      this.emit("agentEvent", sessionId, {
        type: "task_plan_confirm",
        planId: event.planId,
        stepsCount: event.stepsCount,
      } as any);
      return;
    }

    if (event.type === "task_step") {
      let steps = this.sessionSteps.get(sessionId);
      if (!steps) {
        steps = new Map();
        this.sessionSteps.set(sessionId, steps);
      }
      steps.set(event.stepId, {
        status: event.status,
        detail: event.detail,
        result: event.result,
      });

        if (event.status === 'running') {
          const titles = this.sessionStepTitles.get(sessionId);
          const stepTitle = titles?.get(event.stepId) || event.detail || `步骤 ${(event.stepIndex || 0) + 1}`;
          this.sessionCurrentStep.set(sessionId, {
            planId: event.planId,
            stepId: event.stepId,
            stepIndex: event.stepIndex,
            stepTitle,
          });
        } else {
        this.sessionCurrentStep.delete(sessionId);
      }

      this.emit("agentEvent", sessionId, {
        type: "task_step",
        planId: event.planId,
        stepId: event.stepId,
        stepIndex: event.stepIndex,
        status: event.status,
        detail: event.detail,
        result: event.result,
        retryCount: event.retryCount,
      } as any);
      try {
        const mgr = this.getSessionMgr();
        if (mgr && event.stepId) {
          mgr.updateTaskStep(event.stepId, {
            status: event.status,
            resultSummary: event.result || event.detail || undefined,
            startedAt: event.status === 'running' ? new Date().toISOString() : undefined,
            completedAt: (event.status === 'completed' || event.status === 'failed')
              ? new Date().toISOString() : undefined,
          } as any);
          if (event.planId && event.stepIndex !== undefined) {
            mgr.updateTaskPlan(event.planId, { currentStepIndex: event.stepIndex } as any);
          }
        }
      } catch (e) { /* persistence is best-effort */ }
      return;
    }

    if (event.type === "task_pause") {
      this.emit("agentEvent", sessionId, {
        type: "task_pause",
        planId: event.planId,
        stepId: event.stepId,
        reason: event.reason,
        message: event.message,
      } as any);

      // 发送暂停文本
      this.emit("agentEvent", sessionId, {
        type: "text",
        content: `任务暂停: ${event.message || event.reason || "等待处理"}`,
      } as WSMessage);

      return;
    }

    if (event.type === "task_done") {
      // 先发送完成总结文本，再发 task_done（避免前端提前关 WS 导致丢包）
      const steps = this.sessionSteps.get(sessionId);
      const completed = steps ? Array.from(steps.values()).filter((s: any) => s.status === "completed").length : 0;
      const total = steps ? steps.size : 0;
      const summaryText = typeof event.summary === 'string' && event.summary.trim()
        ? event.summary.trim()
        : `任务执行已结束${total > 0 ? `，共完成 ${completed}/${total} 个步骤` : ''}。`;
      this.emit("agentEvent", sessionId, {
        type: "text",
        content: `\n\u2063SUMMARY\u2063\n${summaryText}`,
      } as WSMessage);

      this.emit("agentEvent", sessionId, {
        type: "task_done",
        planId: event.planId,
        status: event.status,
        summary: event.summary,
      } as any);

      if (Evaluator) {
        const steps = this.sessionSteps.get(sessionId);
        const intent = this.sessionIntents.get(sessionId);
        if (steps && intent && steps.size > 0) {
          const stepsList = Array.from(steps.entries()).map(([id, step], idx) => ({
            index: idx,
            id,
            description: step.detail || `Step ${id}`,
            status: (step.status === 'completed' ? 'completed' :
                     step.status === 'failed' ? 'failed' : 'skipped') as any,
          }));
          const succeeded = stepsList.filter(s => s.status === 'completed').length;
          const failed = stepsList.filter(s => s.status === 'failed').length;

          const evaluationResult = {
            goalAchieved: failed === 0,
            steps: stepsList,
            summary: { succeeded, failed, skipped: stepsList.length - succeeded - failed },
          };

          const configKey = this.sessionConfigKeys.get(sessionId);
          const provider = configKey ? this.providerCache.get(configKey) : null;
          if (provider) {
            const sessionIntentData = { ...intent };
            void (async () => {
              try {
                const evaluator = new Evaluator(provider, { maxAutoIterations: 3, autoSuggestEnabled: true });
                const evalResult = await evaluator.evaluate(
                  evaluationResult as any,
                  { goal: sessionIntentData.goal, scope: { riskLevel: sessionIntentData.riskLevel }, constraints: [], missingInfo: [], files: [], operations: [] },
                  0,
                );
                if (!evalResult.goalAchieved && evalResult.suggestions.length > 0) {
                  for (const suggestion of evalResult.suggestions) {
                    console.log(`[Evaluator] 待改进: ${suggestion}`);
                  }
                }
              } catch { /* evaluator is best-effort */ }
            })();
          }
        }
        this.sessionSteps.delete(sessionId);
        this.sessionIntents.delete(sessionId);
        this.sessionCurrentStep.delete(sessionId);
        this.sessionStepTitles.delete(sessionId);
      }
      try {
        const mgr = this.getSessionMgr();
        if (mgr && event.planId) {
          mgr.updateTaskPlan(event.planId, {
            status: event.status === 'completed' ? 'completed' :
                    event.status === 'cancelled' ? 'cancelled' : 'failed',
            completedAt: new Date().toISOString(),
          } as any);
        }
      } catch (e) { /* persistence is best-effort */ }
      return;
    }

    if (event.type === "tool_start" || event.type === "tool_end") {
      const currentStep = this.sessionCurrentStep.get(sessionId);
      if (currentStep) {
        wsMsg.stepId = currentStep.stepId;
        wsMsg.stepIndex = currentStep.stepIndex;
        wsMsg.stepDescription = currentStep.stepTitle;
      }
    }

    this.emit("agentEvent", sessionId, wsMsg);

    if (event.type === "tool_end") {
      const toolName = event.toolName || "";
      const fileTools = ["write_file", "write_files", "apply_patch", "edit_file", "bash", "exec"];
      if (fileTools.includes(toolName)) {
        this.emit("agentEvent", sessionId, {
          type: "file_changed",
          filePath: (event.params?.path || event.params?.filePath || ""),
        } as WSMessage);
      }
    }
  }

  /**
   * 取消某会话正在运行的 Agent。
   *
   * 调用底层 agent.cancel()，并解除活跃标记；若正处于「计划确认」等待中，
   * 把 Promise resolve(false) 解除悬挂。
   *
   * @param sessionId 会话 ID
   */
  cancelAgent(sessionId: string) {
    const agent = this.activeAgents.get(sessionId);
    if (agent) {
      agent.cancel?.();
      this.activeAgents.delete(sessionId);
    }
    const planEntry = this.pendingPlanConfirmations.get(sessionId);
    if (planEntry) {
      planEntry.resolve(false);
      this.pendingPlanConfirmations.delete(sessionId);
    }
  }
}

/** 全局单例：所有路由/WS 共享同一个 AgentService 实例。 */
export const agentService = new AgentService();
