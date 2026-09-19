import { EventEmitter } from "events";
import type { WSMessage } from "../types/index.js";
// 静态类型导入（core 已 build 出 dist + .d.ts，web 通过 workspace 软链解析；仅类型，运行时不强依赖）
import type { TaskStep, PlanStep, TaskPlanStep, TaskSummary } from "@ai-tool/core";
// Agent 注册表（§3.1）：按目录索引 AgentLoop，替代散落的 new AgentLoop / sessionAgents Map
import { SingleAgentRegistry, normalizeProjectPath } from "@ai-tool/core";

/** planner 的 TaskStep.safety.level('safe'|'caution'|'danger') → PlanStep.safety('safe'|'risky'|'dangerous') */
function toPlanSafety(level?: string): 'safe' | 'risky' | 'dangerous' {
  const l = (level || 'safe').toLowerCase();
  return l.includes('danger') ? 'dangerous' : l.includes('caution') || l.includes('risky') ? 'risky' : 'safe';
}
/** planner 的 TaskStep.complexity(number) → PlanStep.complexity */
function toPlanComplexity(c?: number): 'simple' | 'moderate' | 'complex' {
  const n = c ?? 3;
  return n <= 3 ? 'simple' : n <= 7 ? 'moderate' : 'complex';
}
/** 当 Provider 未吐 reasoning_content 时，由步骤结构合成一段规划说明（G1 兜底，零额外 LLM 调用） */
function synthesizePlanRationale(plan: { steps: TaskStep[] }, intent: { goal: string }): string {
  const total = plan.steps.length;
  const caution = plan.steps.filter(s => s.safety?.level === 'caution').length;
  const danger = plan.steps.filter(s => s.safety?.level === 'danger').length;
  const lines = plan.steps.map((s, i) => `  ${i + 1}. ${s.description}（${s.safety?.level || 'safe'}）`);
  const tail = caution + danger > 0
    ? `，其中 ${caution} 步需谨慎、${danger} 步较危险（执行前会向你确认）`
    : '';
  return `针对「${intent.goal}」，我将任务拆为 ${total} 步${tail}：\n${lines.join('\n')}`;
}

/** §10.4 层2 重放:持久化事件前剥离超大字段（oldContent/newContent），仅保留结构用于回放 */
function stripBigFields(event: any): any {
  if (event.type === 'file_changed') {
    const { oldContent, newContent, diff, ...rest } = event;
    return { ...rest, diff: (diff || '').slice(0, 4000) };
  }
  return event;
}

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
  // 以下符号可能未全部在 @ai-tool/core 的公开类型中导出，统一经一次 any 边界取整模块（§7①：动态导入边界仅此一处）
  const anyCore = core as any;
  ContextComposer = anyCore.ContextComposer;
  MemoryRetriever = anyCore.MemoryRetriever;
  ThreadManager = anyCore.ThreadManager;
  TopicDetector = anyCore.TopicDetector;
  PostProcessor = anyCore.PostProcessor;
  IntentAnalyzer = anyCore.IntentAnalyzer;
  TaskPlanner = anyCore.TaskPlanner;
  AutoConfirmGate = anyCore.AutoConfirmGate;
  Evaluator = anyCore.Evaluator;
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
/** 轻量非加密哈希,仅用于缓存键区分,不泄露明文(apiKey/baseURL) */
function shortHash(s: string): string {
  let h = 0;
  for (let i = 0; i < s.length; i++) {
    h = (Math.imul(31, h) + s.charCodeAt(i)) | 0;
  }
  return (h >>> 0).toString(36);
}

/** Provider 缓存键:必须含 apiKey/baseURL(复盘 §18.6.2 H2),否则同模型不同凭据/地址会共用首个 Provider */
function providerCacheKey(config: {
  providerId: string;
  apiKey: string;
  model: string;
  baseURL: string;
}): string {
  return `${config.providerId}-${config.model}-${shortHash(config.apiKey)}-${shortHash(config.baseURL)}`;
}

function makeConfigKey(config: {
  providerId: string;
  apiKey: string;
  model: string;
  baseURL: string;
  execution?: { mode?: string };
}): string {
  return `${config.providerId}|${config.model}|${config.baseURL}|${shortHash(config.apiKey)}|${config.execution?.mode || "auto"}`;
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

/**
 * 单次 runAgent 的运行配置（前端 /api/chat/send 携带）。
 *
 * 抽成具名类型：此前 runAgent / guardedRun / QueuedRun 三处各写一份内联字面量，
 * 新增字段极易漏改（本次 permissionPreset / supervision 就属于这类"透传断链"重灾区）。
 */
export interface RunAgentConfig {
  providerId: string;
  apiKey: string;
  model: string;
  baseURL: string;
  maxTurns: number;
  toolTimeout: number;
  maxContextTokens?: number;
  projectPath?: string;
  execution?: {
    mode?: "auto" | "direct" | "plan";
  };
  /** §4.8.1 权限档位：autonomous / balanced / cautious / strict（默认 balanced） */
  permissionPreset?: string;
  /** §4.8 监督粒度：off / step / risky-only / full（默认 step） */
  supervision?: string;
  /** §4.8 各命令细项覆盖：命令名 → allow/deny/ask（覆盖档位裁决，硬底线不受影响） */
  toolPermissions?: Record<string, "allow" | "deny" | "ask">;
  /** 前端发送时生成的 assistant 消息 id（权威主键）：服务端落库复用，刷新回放时执行流 key 与消息 id 对齐 */
  assistantId?: string;
}

/** RES-4：同会话在途时排队的待执行消息（串行执行，避免并发消息静默丢弃）。 */
interface QueuedRun {
  message: string | { type: string; text?: string; image_url?: { url: string } }[];
  config: RunAgentConfig;
}

export class AgentService extends EventEmitter {
  /** 当前正在运行（活跃）的 Agent 实例，按 sessionId 索引。 */
  private activeAgents = new Map<string, any>();
  /** Provider 实例缓存，按 providerCacheKey 索引(含 apiKey/baseURL,§18.6.2 H2)，避免重复创建与凭据串台。 */
  private providerCache = new Map<string, any>();
  /** Agent 注册表（§3.1）：按目录（projectPath）索引 AgentLoop，一个目录一个 agent、跨任务复用。 */
  private agentRegistry = new SingleAgentRegistry();
  /** 会话 → 其绑定目录（projectPath）映射，用于从 sessionId 反查注册表中的 agent。 */
  private sessionProjectMap = new Map<string, string>();
  /** 会话 → 其精确 Agent 实例（F1 修复：补充 session 维度精确索引，状态查询不再落到同目录他人 agent）。 */
  private sessionAgentMap = new Map<string, any>();
  /** 每个会话正在进行的 runAgent Promise(§18.6.3 H3 在途守卫,避免 WS 抖动重发导致双开)。 */
  private runPromises = new Map<string, Promise<void>>();
  /** RES-4：同会话在途时的消息队列，当前任务结束后依次串行执行。 */
  private messageQueue = new Map<string, QueuedRun[]>();
  /** RES-4：当前在途请求的用户消息，用于重连复用时去重（相同消息直接复用而非重复执行）。 */
  private currentMessage = new Map<string, string | { type: string; text?: string; image_url?: { url: string } }[]>();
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
  /** 挂起的中断元数据（mask 等），用于 resolve 时按凭证脱敏落库（§4.1.4 / §6）。 */
  private pendingInterruptMeta = new Map<string, { mask: boolean; planId?: string; stepId?: string; kind: string; title?: string; message?: string; options?: Array<{ id: string; label: string }> }>();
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
  /** P0 用量统计：每个会话最近一次收到的 cost_update 累计值，用于计算增量（避免后端重复累加） */
  private lastCostSnapshot = new Map<string, { in: number; out: number; cost: number }>();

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
  /**
   * 手动压缩上下文（POST /api/chat/compact）：把会话较早的对话历史摘要为一条、
   * 保留最近若干轮，释放上下文窗口空间。摘要通过当前 Provider 的 LLM 生成，
   * 落库到 SQLite（saveSession 全量替换消息），下次对话即加载压缩后的历史。
   *
   * 与 core 运行期自动压缩（agent-loop 85% / context-composer 90%）互补：
   * 自动压缩是内存态、不持久；本方法提供用户主动、可持久化的压缩入口。
   *
   * @param sessionId 会话 ID
   * @returns 压缩前后消息条数；无可压缩内容时 skipped=true
   */
  async compactSession(sessionId: string): Promise<{ ok: boolean; beforeCount: number; afterCount: number; skipped?: boolean; error?: string }> {
    try {
      await loadCore();
      const mgr: any = this.getSessionMgr();
      if (!mgr) return { ok: false, beforeCount: 0, afterCount: 0, error: "会话管理器不可用" };
      const meta = mgr.getSessionMeta(sessionId);
      if (!meta) return { ok: false, beforeCount: 0, afterCount: 0, error: "会话不存在" };

      const raw = (mgr.loadSession(sessionId) || []) as any[];
      const beforeCount = raw.length;
      // 保留最近 6 条（约 3 轮）原样，其余需要摘要
      const KEEP = 6;
      if (raw.length <= KEEP) {
        return { ok: true, beforeCount, afterCount: beforeCount, skipped: true };
      }
      const recent = raw.slice(-KEEP);
      const older = raw.slice(0, raw.length - KEEP);

      // 选定 Provider：优先匹配本会话模型所属 provider，否则取当前激活 provider
      const config = configStore.loadConfig();
      const providers = (config && config.providers) || [];
      const fallbackProv =
        providers.find((pp: any) => pp.id === config.activeProvider) || providers[0];
      const prov =
        providers.find((pp: any) => pp.model === meta.model) ||
        providers.find((pp: any) => (meta.model || "").includes(pp.id)) ||
        fallbackProv;
      if (!prov) return { ok: false, beforeCount, afterCount: beforeCount, error: "无可用 Provider" };

      const provider = createProviderFn(prov.id, prov.apiKey || "placeholder", prov.model, prov.baseURL);

      const historyText = older
        .filter((m: any) => m.role === "user" || m.role === "assistant")
        .map((m: any) => `[${m.role}] ${typeof m.content === "string" ? m.content : JSON.stringify(m.content || "")}`)
        .join("\n\n");
      if (!historyText.trim()) {
        return { ok: true, beforeCount, afterCount: beforeCount, skipped: true };
      }

      const prompt: any[] = [
        {
          role: "user",
          content:
            "请将以下对话历史压缩为简洁、结构化的中文摘要，保留：关键决策、已做的代码改动、用户偏好、" +
            "未完成的任务、重要的文件路径。不要遗漏后续步骤依赖的信息。不超过 800 字：\n\n" +
            historyText,
        },
      ];

      let summary = "";
      for await (const chunk of provider.chat(prompt, { model: meta.model || prov.model })) {
        summary += (chunk && chunk.content) || "";
      }
      summary = summary.trim();
      if (!summary) {
        return { ok: false, beforeCount, afterCount: beforeCount, error: "摘要生成为空（LLM 无返回）" };
      }

      // 以「历史参考」用户消息承载摘要，与 context-composer 的注入风格一致；
      // 保留最近 KEEP 条原样，下次对话加载即得到压缩后的历史。
      const summaryMsg: any = { role: "user", content: "【历史对话摘要（已手动压缩）】\n" + summary };
      const newMessages = [summaryMsg, ...recent];
      mgr.saveSession(sessionId, meta.name, newMessages, meta.projectPath, meta.model);

      return { ok: true, beforeCount, afterCount: newMessages.length };
    } catch (e: any) {
      return { ok: false, beforeCount: 0, afterCount: 0, error: e?.message || String(e) };
    }
  }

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
        // 问题9/§4.9：把 ragService 注入全局 MainAgent 单例，供 WorkspaceAgent 通过 mainAgent 查询/记录用户画像
        try {
          const { mainAgent } = await import("@ai-tool/core");
          mainAgent.setRagService(this.ragService);
        } catch { /* best-effort */ }
      } catch { /* RAG init failure is non-fatal */ }
    }
    this.initialized_ = true;
  }

  /**
   * 清理会话的全部运行时状态。
   *
   * 包括 Agent 实例、缓存、任务步骤/意图等，并解除会话管理器中的会话。
   * 挂起的中断（interrupt）由 core AgentLoop 在 cancel 时随 generator 结束而回收，无需此处手动 resolve。
   *
   * @param sessionId 会话 ID
   */
  /**
   * F2 辅助：统计当前仍有其他会话绑定到同一目录（projectPath）的数量。
   * 用于「释放目录 agent 缓存」前判断是否有别处在用——有则不可释放，避免殃及同目录其他会话。
   */
  private sessionsSharingProject(projectPath: string, exceptSessionId?: string): number {
    if (!projectPath) return 0;
    const key = normalizeProjectPath(projectPath);
    let count = 0;
    for (const [sid, p] of this.sessionProjectMap) {
      if (sid === exceptSessionId) continue;
      if (normalizeProjectPath(p) === key) count++;
    }
    return count;
  }

  clearSession(sessionId: string) {
    // F2: 仅清理本会话的精确 agent 引用；只有当同一目录无其他会话在用时才释放注册表缓存槽位，
    // 避免「删除一个会话却清掉整个目录 agent、殃及同目录其他会话」(原 release(projPath) 粒度过宽)。
    const projPath = this.sessionProjectMap.get(sessionId);
    this.sessionAgentMap.delete(sessionId);
    if (projPath && this.sessionsSharingProject(projPath, sessionId) === 0) {
      this.agentRegistry.release(projPath);
    }
    this.sessionProjectMap.delete(sessionId);
    this.sessionConfigKeys.delete(sessionId);
    this.threadManagers.delete(sessionId);
    this.contextComposers.delete(sessionId);
    const mgr = this.getSessionMgr();
    if (mgr) {
      mgr.deleteSession(sessionId);
    }
  }

  /**
   * 处理用户对一次 HITL 中断的响应（决策①，§4.6）。
   *
   * 1. 调 core AgentLoop 实例的 `resolveInterrupt(interruptId, resp)` 解锁 executePlan / runStepReAct 中
   *    挂起的 Promise（generator 在 `for await` 中自然暂停，resolve 后继续；响应已回流 LLM 重推理）；
   * 2. 把响应落库 task_interrupts（status=resolved，mask 类凭证脱敏为占位符，不落明文，§6）。
   *
   * @param sessionId 会话 ID（定位活跃 AgentLoop 实例）
   * @param interruptId 中断唯一 id
   * @param resp 用户响应（confirm/choice/input）
   */
  resolveInterrupt(sessionId: string, interruptId: string, resp: any): void {
    const agent = this.activeAgents.get(sessionId);
    if (agent && typeof agent.resolveInterrupt === 'function') {
      try {
        agent.resolveInterrupt(interruptId, resp);
      } catch { /* agent 可能已结束，忽略 */ }
    }
    // 落库：mask 类凭证脱敏
    let responseText: string;
    const meta = this.pendingInterruptMeta.get(interruptId);
    if (meta?.mask && resp?.kind === 'input') {
      responseText = '[REDACTED]';
    } else {
      try { responseText = JSON.stringify(resp); } catch { responseText = String(resp); }
    }
    this.pendingInterruptMeta.delete(interruptId);
    try {
      const mgr = this.getSessionMgr();
      if (mgr && typeof mgr.resolveTaskInterrupt === 'function') {
        mgr.resolveTaskInterrupt(interruptId, responseText);
      }
    } catch { /* persistence is best-effort */ }
  }

  /**
   * #24 实时注入（运行中指定发送）：把用户补充信息推给本会话活跃 AgentLoop，
   * 使其在下一轮 LLM 调用前并入当前上下文重新推理（场景1：补充/纠错上一轮）。
   * 仅在 agent 正在运行时接受；无活跃实例或 agent 已结束返回 false。
   *
   * @param sessionId 会话 ID
   * @param content 用户补充文本
   * @returns 是否接受
   */
  injectMessage(sessionId: string, content: string): boolean {
    const agent = this.activeAgents.get(sessionId);
    // web/server 的活跃实例即 core AgentLoop（activeAgents 直接存 AgentLoop，非 AgentBridge），
    // 故调用其 injectUserMessage；兼容层（如 packages/server 的 AgentBridge.injectMessage）各自委托同名 core 方法。
    if (agent && typeof agent.injectUserMessage === "function") {
      try {
        return agent.injectUserMessage(content);
      } catch {
        return false;
      }
    }
    return false;
  }

  /**
   * 把中断事件转发给前端并登记元数据（实时转发与 WS 重连补发共用，§S1/§4.6）。
   */
  private emitInterruptToClient(sessionId: string, event: any): void {
    this.emit("agentEvent", sessionId, {
      type: "interrupt",
      interruptId: event.interruptId,
      stepId: event.stepId,
      planId: event.planId,
      kind: event.kind,
      title: event.title,
      message: event.message,
      options: event.options,
      allowCustom: event.allowCustom,
      mask: event.mask,
      placeholder: event.placeholder,
      riskLevel: event.riskLevel,
      impact: event.impact,
      // §4.8.2 信任渐进：core 裁决的「本次是否可记住」必须透传，否则前端只能靠 riskLevel 猜
      allowRemember: event.allowRemember,
    } as WSMessage);
    // 记录元数据，供 resolve 时按 mask 脱敏落库
    this.pendingInterruptMeta.set(event.interruptId, {
      mask: !!event.mask,
      planId: event.planId,
      stepId: event.stepId,
      kind: event.kind,
      title: event.title,
      message: event.message,
      options: event.options,
    });
    try {
      const mgr = this.getSessionMgr();
      if (mgr && typeof mgr.saveTaskInterrupt === 'function') {
        mgr.saveTaskInterrupt({
          id: event.interruptId,
          planId: event.planId,
          stepId: event.stepId,
          type: event.kind,
          prompt: `${event.title || ''}${event.message ? `\n${event.message}` : ''}`.trim(),
          options: event.options,
          allowCustom: event.allowCustom,
          mask: event.mask,
          riskLevel: event.riskLevel,
        });
      }
    } catch { /* persistence is best-effort */ }
  }

  /**
   * §S1：WS 连接建立时若该会话有挂起 HITL 中断，主动补发给前端恢复卡片，
   * 避免「切会话再切回」后中断卡消失、core 仍在 await resolveInterrupt 导致 agent 永久挂起。
   */
  replayPendingInterrupt(sessionId: string): void {
    const agent = this.activeAgents.get(sessionId) || this.sessionAgentMap.get(sessionId);
    if (!agent || typeof agent.getPendingInterrupt !== 'function') return;
    const pending = agent.getPendingInterrupt();
    if (pending) this.emitInterruptToClient(sessionId, pending);
  }

  /**
   * §S1/L1：判断某会话后台 agent 是否仍有「挂起（未解决）的 HITL 中断」。
   * 用于 `/task-state` 快照，使前端在「run() 直接模式（无 plan）中断」场景下也能触发 resumeWS 恢复卡片。
   */
  hasPendingInterrupt(sessionId: string): boolean {
    const agent = this.activeAgents.get(sessionId) || this.sessionAgentMap.get(sessionId);
    if (!agent || typeof agent.getPendingInterrupt !== 'function') return false;
    return !!agent.getPendingInterrupt();
  }

  /**
   * §L7：判断某会话后台 agent 是否仍处于「主运行循环进行中（thinking/acting）」。
   * 用于 `/task-state` 快照，使前端在「run() 直接模式（无 plan、无挂起中断）的纯运行态」
   * 切回会话时也能触发 resumeWS 重建 WS 订阅、实时刷新 UI。
   */
  isRunning(sessionId: string): boolean {
    const agent = this.activeAgents.get(sessionId) || this.sessionAgentMap.get(sessionId);
    if (!agent || typeof agent.isRunning !== 'function') return false;
    return !!agent.isRunning();
  }

  /** 列出本会话全部「记住的授权」（§4.8.2 信任管理面板） */
  listTrustGrants(sessionId: string): Array<{ id: string; toolName: string; riskClass: string; grantedAt: string; expiresAt: string | null }> {
    const mgr = this.getSessionMgr();
    if (mgr && typeof mgr.listTrustGrants === 'function') {
      return mgr.listTrustGrants(sessionId);
    }
    return [];
  }

  /** 收回一条「记住的授权」（§4.8.2 信任管理面板） */
  revokeTrustGrant(sessionId: string, toolName: string, riskClass: string): void {
    const mgr = this.getSessionMgr();
    if (mgr && typeof mgr.deleteTrustGrant === 'function') {
      mgr.deleteTrustGrant(sessionId, toolName, riskClass);
    }
  }

  /** 列出全部用户画像条目（记忆面板展示，读结构化 SQLite 真相源） */
  listUserProfileEntries(): Array<{ id: string; kind: string; text: string; sessionId: string; createdAt: string; lastSeenAt: string }> {
    const mgr = this.getSessionMgr();
    if (mgr && typeof mgr.listUserProfileEntries === 'function') {
      return mgr.listUserProfileEntries();
    }
    return [];
  }

  /** 删除一条用户画像条目（记忆面板逐条删除） */
  deleteUserProfileEntry(id: string): void {
    const mgr = this.getSessionMgr();
    if (mgr && typeof mgr.deleteUserProfileEntry === 'function') {
      mgr.deleteUserProfileEntry(id);
    }
  }

  /** 清空全部用户画像（记忆重置） */
  clearUserProfileEntries(): void {
    const mgr = this.getSessionMgr();
    if (mgr && typeof mgr.clearUserProfileEntries === 'function') {
      mgr.clearUserProfileEntries();
    }
    const rag = (this as any).ragService;
    if (rag && typeof rag.clearUserProfile === 'function') {
      rag.clearUserProfile().catch(() => {});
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
  private async getOrCreateContextComposer(sessionId: string, provider: any, maxContextTokens?: number): Promise<any> {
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

    const composer = new ContextComposer(memoryRet, threadMgr, provider, {
      maxContextTokens: maxContextTokens || 8192,
    });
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
    config: RunAgentConfig
  ): Promise<void> {
    // §18.6.3 H3 + RES-4：同会话在途守卫。WS 抖动断开后，前端 close 会把 isRunning 重置为 false，
    // 用户可能误以为任务已停而发出新消息；后端不能静默丢弃，也不能重复开 run 共享 messages。
    // 策略：
    //  - 与当前在途消息相同（重连复用同一请求）→ 去重，直接复用在途 Promise，避免重复执行；
    //  - 不同的新消息（真实并发）→ 入队，当前任务结束后自动串行执行，不再静默丢失。
    const inFlight = this.runPromises.get(sessionId);
    if (inFlight) {
      if (this.isSameMessage(this.currentMessage.get(sessionId), message)) {
        return inFlight; // 重连去重
      }
      const q = this.messageQueue.get(sessionId) || [];
      q.push({ message, config });
      this.messageQueue.set(sessionId, q);
      return; // 不入队这条的 Promise，HTTP 立即返回；消息已留存，待当前任务结束续跑
    }
    this.currentMessage.set(sessionId, message);
    const p = this.guardedRun(sessionId, message, config);
    this.runPromises.set(sessionId, p);
    p.finally(() => {
      if (this.runPromises.get(sessionId) === p) this.runPromises.delete(sessionId);
      this.currentMessage.delete(sessionId);
      // RES-4：当前任务结束，若有排队消息则串行续跑（递归复用同一守卫逻辑）
      const next = this.messageQueue.get(sessionId)?.shift();
      if (next) {
        void this.runAgent(sessionId, next.message, next.config);
      } else {
        this.messageQueue.delete(sessionId);
      }
    });
    return p;
  }

  /** RES-4：判断两条用户消息是否相同（用于重连复用去重）。 */
  private isSameMessage(
    a: string | { type: string; text?: string; image_url?: { url: string } }[] | undefined,
    b: string | { type: string; text?: string; image_url?: { url: string } }[],
  ): boolean {
    if (!a) return false;
    return JSON.stringify(a) === JSON.stringify(b);
  }

  /**
   * runAgent 的实际执行体(H3 守卫后委托至此)。
   */
  /**
   * 把指定会话的历史消息加载进 AgentLoop 上下文（隐藏问题 1 修复的一部分）。
   * 跨会话复用 agent 时，setSessionId 已清空 messages，这里负责按「当前会话」重新载入历史，
   * 使 ensureInitialized 在下次 run/executePlan 时把历史注入到 messages（与新建实例行为一致）。
   * 注：mgr.loadSession 为同步方法（返回 Message[]），故本方法同步即可，调用方无需 await。
   */
  private loadSessionHistoryInto(loop: any, sid: string): void {
    try {
      const mgr = this.getSessionMgr();
      if (!mgr) return;
      const rawMessages = mgr.loadSession(sid);
      if (!rawMessages || rawMessages.length === 0) return;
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
        loop.loadHistory(history);
      }
    } catch (err) {
      console.error(`[AgentService] 加载会话 ${sid} 历史消息失败:`, err);
    }
  }

  private async guardedRun(
    sessionId: string,
    message: string | { type: string; text?: string; image_url?: { url: string } }[],
    config: RunAgentConfig
  ): Promise<void> {
    await loadCore();

    // 两层目录模型（§2.4 v2.1）工作区解析优先级：
    //   session.workspaceDir（任务隔离子目录，层2）> session.projectPath（agent 绑定层，层1）
    //   > config.projectPath（前端本次请求携带）> /workspace（占位兜底）
    // 旧会话 workspaceDir 为空 → 回退 projectPath，行为与历史版本完全一致（§2.6 懒兼容）。
    const mgr = this.getSessionMgr();
    const meta = mgr?.getSessionMeta(sessionId);
    const sessionProjectPath = meta?.projectPath?.trim();
    /** 用户明确：选中的目录即 agent 工作空间。cwd 直接落在 projectPath（层1，选中的目录），
     *  不再隔离到任务子目录(层2 workspaceDir)。任务子目录仅作逻辑分组记录，不作为 file/bash/search 的 cwd。 */
    const projectPath = sessionProjectPath || config.projectPath?.trim() || "/workspace";
    const workspacePath = projectPath;

    // 【#27 缺 API Key 早返回】
    // 没有 Key 时若继续，代码会用 "placeholder" 兜底创建 Provider，导致一连串莫名 401，
    // 用户体验极差。因此在此提前拦截，发出清晰可操作的中文提示后直接返回，绝不进入执行。
    if (!config.apiKey || config.apiKey.trim() === "") {
      const tip = "⚠️ 尚未配置 API Key，无法调用大模型。请先在设置面板填写 API Key 后重试。";
      this.emit("agentEvent", sessionId, { type: "error", content: tip } as WSMessage);
      this.addMessage(sessionId, {
        id: crypto.randomUUID(),
        role: "system",
        content: tip,
        timestamp: Date.now(),
      });
      return;
    }

    // 缓存键必须含 workspacePath（§2.4 验收项）：否则切换任务子目录仍复用旧实例、文件落错目录
    const configKey = `${makeConfigKey(config)}|${workspacePath}`;
    // 层1：目录（projectPath）是 agent 身份锚点——按目录索引注册表，跨任务/跨会话复用同一 agent（§2.2/§3.1）
    this.sessionProjectMap.set(sessionId, projectPath);

    const cachedKey = this.sessionConfigKeys.get(sessionId);
    // F1: 优先取本会话上次的精确实例，再回退注册表(按目录单键)；避免多会话同目录时误归因他人 agent
    let agent: any = this.sessionAgentMap.get(sessionId) || this.agentRegistry.get(projectPath);

    if (agent && cachedKey !== configKey) {
      // 配置变更（如切换任务子目录）→ 重建该目录 agent，并清理旧上下文编排器
      agent = null;
      this.contextComposers.delete(sessionId);
    }

    if (!agent) {
      const cacheKey = providerCacheKey(config);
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

      const registry = await this.buildToolRegistry();
      const composer = await this.getOrCreateContextComposer(sessionId, provider, config.maxContextTokens);
      const postProcessor = await this.getOrCreatePostProcessor(sessionId);

      // 所有 AgentLoop 经注册表创建（§3.1 硬性约束：禁止业务代码散落 new AgentLoop）
      agent = this.agentRegistry.acquire(projectPath, {
        // cacheKey 含 workspacePath（=选中的目录 projectPath，作为 agent 身份锚点），确保同目录不同任务复用同一 agent（§2.4）
        cacheKey: configKey,
        factory: () => {
          const loop = new AgentLoop({
            provider,
            toolRegistry: registry,
            model: config.model,
            maxTurns: config.maxTurns || 30,
            toolTimeout: (config.toolTimeout || 120) * 1000,
            maxContextTokens: config.maxContextTokens,
            // cwd 落在选中的目录 projectPath（层1）；所有 file/bash/search 工具 cwd 随之整体迁移，与文件树根一致
            workspacePath,
            contextComposer: composer,
            postProcessor,
            ragService: this.ragService,
            sessionId,
            // §4.8 权限策略注入（此前完全没传 → core 只能吃默认值，四档预设形同虚设）
            permissionPreset: config.permissionPreset as any,
            supervision: config.supervision as any,
            toolOverrides: (config.toolPermissions as any) || {},
          });

          // 加载本会话历史（抽取为 loadSessionHistoryInto，跨会话复用路径共用同一逻辑，见隐藏问题 1 修复）
          this.loadSessionHistoryInto(loop, sessionId);

          return loop;
        },
      });

      this.sessionConfigKeys.set(sessionId, configKey);
    }

    // §4.8 权限策略热更新：AgentRegistry 按目录常驻复用实例，用户在设置里改档位后不会重建 agent。
    // 若不在每次运行时同步，改设置会"看起来没生效"。configKey 刻意不含权限字段——
    // 权限变更不该丢弃已建立的对话上下文，热更新即可。
    try {
      agent.setPermissionPolicy?.(config.permissionPreset, config.supervision, (config.toolPermissions as any) || {});
    } catch (err) {
      console.error(`[AgentService] 同步权限策略失败:`, err);
    }

    // F1: 记录本会话精确 agent 实例，供 isRunning/hasPendingInterrupt/replayPendingInterrupt 精确命中
    this.sessionAgentMap.set(sessionId, agent);
    this.activeAgents.set(sessionId, agent);

    // Issue A：同目录 agent 被跨会话复用时，内部 sessionId 仍是旧会话 → run() 的 round 以旧会话计数累积
    // （用户反馈 #61/#60），且前端组头会把越界的 round 误渲染成 systemPrompt。运行前把身份锚定到当前会话，
    // 使 round 从「当前会话第 1 轮」起算。新实例（factory 内已按当前 sessionId 构造）此判断为 false，无副作用。
    if (typeof agent.getSessionId === "function" && agent.getSessionId() !== sessionId) {
      agent.setSessionId(sessionId);
      // 隐藏问题 1：跨会话复用后，按「当前会话」重新载入历史（setSessionId 已清空 messages，
      // 这里把本会话历史暂存到 historyMessages，下次 run/executePlan 时由 ensureInitialized 注入）
      this.loadSessionHistoryInto(agent, sessionId);
    }

    // F3（完成预留字段）：为「目录级 agent」分配稳定 agentId（按目录派生，跨任务/重启一致），
    // 仅当会话尚未绑定时持久化到 SessionMeta.agent_id/agent_type（§3.1 目录 agent 身份）。
    if (mgr && !meta?.agentId) {
      const stableAgentId = `agent-${normalizeProjectPath(projectPath) || projectPath}`;
      try {
        mgr.updateAgentBinding(sessionId, stableAgentId, 'default');
      } catch (err) {
        console.error(`[AgentService] 绑定目录 agent ${stableAgentId} 失败:`, err);
      }
    }

    const cacheKey = providerCacheKey(config);
    const provider = this.providerCache.get(cacheKey);

    const messageText = typeof message === 'string' ? message : message.find((b: any) => b.type === 'text')?.text || '';
    this.addMessage(sessionId, {
      id: crypto.randomUUID(),
      role: "user",
      content: messageText,
      timestamp: Date.now(),
    });

    // 复用前端下发的 assistantId 作为权威主键：前端执行流落库与刷新回读用同一把钥匙，根治「刷新后执行过程不展示」
    const assistantId = config.assistantId || crypto.randomUUID();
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

    // 【#29 修正 · 用户原则 2026-09-17】一切交给 LLM 识别意图：复杂→出步骤(plan)、简单→出结果(直接答)。
    // 「是否规划」**以 LLM 意图分析（intent.requiresPlan / complexity）为唯一权威**，不再用关键词门否决它。
    // ⚠️ 旧实现（#28 前）bug：shouldExecute = hasActionIntent(message) 是「关键词硬门」，
    //    复杂任务若措辞未命中关键词（如"把项目架构梳理成三步"）→ shouldExecute=false
    //    → `shouldExecute && needsPlan` 恒为 false → 漏掉拆解。用户反馈「复杂任务没拆分出步骤」即此因。
    // 现组合（LLM 主导）：
    //   - 纯知识问答 / 闲聊（LLM: simple 且无操作）→ 不建 plan，走经典 LLM 答；
    //   - 简单任务（LLM: requiresPlan=false 但有操作）→ 不建 plan，直接 agent.run（缓解「一步卡三步」）；
    //   - 复杂/多步任务（LLM: requiresPlan=true）→ 建多步 plan，走 executePlan（出步骤）。
    if (IntentAnalyzer && TaskPlanner && provider) {
      // 问题1/§4.1：规划阶段（analyze + plan 两次 LLM 调用）全程每 5s 心跳，配合下方 progress 占位，
      // 让对话区始终有「思考线」，不再长时间空白（规划阶段本不发 text 事件）。finally 统一清理。
      const planHeartbeat = setInterval(() => {
        this.emit("agentEvent", sessionId, { type: "heartbeat", phase: "plan", ts: Date.now() } as WSMessage);
      }, 5000);
      try {
        // 问题1/§4.1：第一次 LLM 调用（意图分析）前下发进度占位
        this.emit("agentEvent", sessionId, { type: "progress", phase: "plan", message: "⏳ 正在分析需求…" } as WSMessage);
        const analyzer = new IntentAnalyzer(provider);
        // #32 Phase 0 → Phase 1（按设计 context-management-20260629-design.md）：
        // 先「上下文装配(ContextComposer)」再「意图理解(IntentAnalyzer)」，让需求分析/复杂度判定/是否拆解
        // 真正基于组装后的上下文（system + 话题摘要 + 历史记忆 + 近期对话 + 当前问题）。
        // 注：项目策略不追求 token 经济，优先让每次 LLM 调用都掌握充分上下文。
        let intentContext: any[] = [];
        try {
          const composer = await this.getOrCreateContextComposer(sessionId, provider, config.maxContextTokens);
          if (composer) {
            const recentAll = (this.getSessionMgr()?.loadSession(sessionId) || []) as any[];
            const lastMsg = recentAll[recentAll.length - 1];
            // 排除刚写入的当前提问（loadSession 已含本条），避免与 message 重复
            const base =
              lastMsg && typeof lastMsg.content === "string" && lastMsg.content === messageText
                ? recentAll.slice(0, -1)
                : recentAll;
            const assembly = await composer.compose(sessionId, messageText, base as any, 0);
            // 去掉组装结果末尾的 currentSection（当前提问），analyze 会单独把 message 作为「用户请求」传入
            intentContext = (assembly.messages || []).slice(0, -1);
          }
        } catch {
          /* 装配失败不阻断：回退为无额外上下文的意图分析 */
        }
        const intent = await analyzer.analyze(message, intentContext as any);
        this.sessionIntents.set(sessionId, {
          goal: intent.goal || message,
          riskLevel: intent.scope?.riskLevel || 'medium',
        });

        const ops = intent.scope?.operations || [];
        // 维度2（是否规划）：**以 LLM 判断为唯一权威**。LLM 给出 requiresPlan 直接用；
        // 仅当 LLM 漏字段时，才按其 complexity 兜底（complex/moderate → 需规划）。
        needsPlan =
          typeof intent.requiresPlan === "boolean"
            ? intent.requiresPlan
            : intent.complexity === "complex" || intent.complexity === "moderate";
        // 执行模式覆盖（§设置有效性）：direct 强制直接执行、plan 强制先出计划、auto 走意图分析
        const execMode = config.execution?.mode || "auto";
        if (execMode === "direct") needsPlan = false;
        else if (execMode === "plan") needsPlan = true;
        // 维度1（是否算「任务」/ 需落地执行）：LLM 为主——需规划或有操作即算任务；
        // hasActionIntent 关键词**仅作 LLM 缺字段时的兜底**，只影响下方「简单任务」徽标，不再能否决规划。
        shouldExecute = needsPlan || ops.length > 0 || hasActionIntent(message);

        if (needsPlan) {
          // 问题1/§4.1：第二次 LLM 调用（拆解步骤）前下发进度占位
          this.emit("agentEvent", sessionId, { type: "progress", phase: "plan", message: "⏳ 正在规划执行步骤…" } as WSMessage);
          const planner = new TaskPlanner(provider);
          try {
            rawPlan = await planner.plan(intent);
          } catch (planErr) {
            // #30-2：规划失败**不再静默吞掉**。否则用户看到「复杂任务一步结束、任务拆分面板空白」却无从解释。
            // 记录错误并透出一条 warn 到对话区（LogPanel 可见），随后照常退回直接执行（不阻断本轮）。
            console.error("[AgentService] 任务规划失败（LLM 未返回可用计划），本轮退回直接执行:", planErr);
            this.emit("agentEvent", sessionId, {
              type: "server_log",
              level: "warn",
              message: `任务规划失败，本轮退回直接执行：${planErr instanceof Error ? planErr.message : String(planErr)}`,
            } as WSMessage);
          }
          if (rawPlan && rawPlan.steps && rawPlan.steps.length > 0) {
            // Convert planner TaskStep[] to PlanStep[] for AgentLoop（保留嵌套元数据）
            plan = {
              id: rawPlan.id,
              totalComplexity: rawPlan.totalComplexity,
              estimatedDuration: rawPlan.estimatedDuration,
              steps: rawPlan.steps.map((s: TaskStep): PlanStep => ({
                id: s.id,
                index: s.index,
                description: s.description,
                expectedOutcome: s.description,
                safety: toPlanSafety(s.safety?.level),
                complexity: toPlanComplexity(s.complexity),
                dependencies: (s.dependencies || []).map((d: number) => {
                  const depStep = rawPlan.steps.find((ds: TaskStep) => ds.index === d)
                    || rawPlan.steps[d - 1];
                  return depStep?.id || `step-${d}`;
                }),
                status: 'pending',
                parentStepId: s.parentStepId ?? undefined, // P1-2 嵌套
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
                mgr.saveTaskSteps(rawPlan.id, rawPlan.steps.map((s: TaskStep) => ({
                  id: s.id,
                  index: s.index,
                  title: s.description,
                  description: s.description,
                  status: 'pending',
                  safety: (s.safety?.level || 'safe'),
                  complexity: (s.complexity && s.complexity <= 3 ? 'simple' : s.complexity <= 7 ? 'moderate' : 'complex'),
                  dependencies: (s.dependencies || []).map((d: number) => `step-${d}`),
                  parentStepId: s.parentStepId ?? undefined, // P1-2 嵌套
                  depth: s.depth ?? 0,
                  path: s.path ?? '',
                })));
              }
            } catch (e) {
              console.error('[AgentService] 保存计划到数据库失败:', e);
            }
          } else {
            // #35：LLM 判为需要拆解、但规划器未产出任何步骤（空列表）→ 不建 plan，
            // 前端「任务拆分」面板也不会出现。此处显式留痕，避免「面板空白」无迹可查。
            console.warn('[AgentService] 规划器返回空步骤列表，本轮不建计划（退回直接执行）');
            this.emit("agentEvent", sessionId, {
              type: "server_log",
              level: "warn",
              message:
                "规划未产出步骤（模型返回空列表），本轮改为直接执行；若确需拆解，请补充更明确的目标或改用「先计划」模式。",
            } as WSMessage);
          }
        }
        // ⚠️ 2026-09-17 修复：本段（规划推理 thinking + 落库 + 画像）原本位于 `if (shouldExecute && needsPlan)` **之外**。
        // 简单任务（needsPlan=false）路径下 rawPlan 恒为 null → `rawPlan.reasoning` 抛空指针 → 被外层
        // `catch { /* task planning is optional */ }` 静默吞掉；更严重的是它连带让下面 `isSimpleTask = ...` 那行
        // 永不执行，于是「既不建计划、也不标记简单任务」，用户看到的就是「一步就结束、无任何工具调用」。
        // 现统一收敛进 `if (rawPlan)` 守卫内，保证只有真的生成了计划才走这部分。
        if (rawPlan) {
        // G1 深度思考：规划推理（thinking 事件，phase=plan），优先复用 Provider reasoning_content，否则合成兜底说明
        const plannerThinking = (rawPlan.reasoning && rawPlan.reasoning.trim().length > 0)
          ? rawPlan.reasoning
          : synthesizePlanRationale(rawPlan, intent);
        this.emit("agentEvent", sessionId, {
          type: "thinking",
          phase: "plan",
          planId: rawPlan.id,
          content: plannerThinking,
        } as WSMessage);
        try {
          const mgr = this.getSessionMgr();
          if (mgr) mgr.updateTaskPlan(rawPlan.id, { plannerThinking });
        } catch { /* persistence is best-effort */ }

        // 越用越理解用户（§4.7.3 G1）：把规划推理（用户目标/约束/思维方式）写入 user_profile。
        // ① 结构化落库（记忆真相源，不依赖 embedding）：始终尝试，失败显式暴露。
        // ② 向量索引（语义检索增强，best-effort）：embedding 不可用时结构化副本仍留存，记忆不丢。
        try {
          const mgr = this.getSessionMgr();
          if (mgr) mgr.saveUserProfileEntry({ kind: 'planner_thinking', text: plannerThinking, sessionId });
        } catch (err) {
          console.error("[AgentService] saveUserProfileEntry (planner_thinking, structured) failed:", err);
        }
        if (plannerThinking && this.ragService) {
          this.ragService.indexUserProfile([{
            kind: 'planner_thinking',
            text: plannerThinking,
            sessionId,
            timestamp: Date.now(),
          }]).catch(() => {});
        }
        }

        // LLM 判为简单任务（requiresPlan=false）且有落地动作：不建 plan，直接 agent.run 出结果；
        // 纯问答（无操作且不需规划）则不标简单任务徽标。
        isSimpleTask = shouldExecute && !needsPlan;
      } catch (planningErr) {
        // #30-2：规划块内任何未预期异常都留痕（原先 `catch { /* optional */ }` 静默吞），
        // 避免「复杂任务未被拆解 / 简单任务无徽标」这类退化无迹可查。此处不阻断本轮，照常退回直接执行。
        console.error("[AgentService] 意图/规划流程异常，本轮退回直接执行:", planningErr);
      }
      finally {
        // 问题1/§4.1：规划结束（无论成败）停止心跳
        clearInterval(planHeartbeat);
      }
    }

    // #31-③-1：轮末总结必须覆盖所有终态（正常 / 取消 / 出错），每次运行只发一次。
    // roundOutcome 记录终态，供 summarizeRound 如实措辞（取消/中断不谎报"已完成"）。
    let roundOutcome: "done" | "cancelled" | "error" = "done";
    let roundSummarySent = false;
    const emitRoundSummaryOnce = async (): Promise<void> => {
      if (roundSummarySent) return;
      roundSummarySent = true;
      try {
        // 超时保护：总结是一次 LLM 调用，不能让它无限拖住 WS 收尾（#31）。
        await Promise.race([
          this.emitRoundSummary(sessionId, agent, assistantMsg.id, roundOutcome),
          new Promise((resolve) => setTimeout(resolve, 8000)),
        ]);
      } catch {
        /* 总结生成失败非致命，前端回退本地汇总 */
      }
    };

    try {
      if (useExecutePlan && plan) {
        // HITL 计划级确认：不再由 Web 前置布尔门处理（已移除 task_plan_confirm 门），
        // 改由 core executePlan 的首个 interrupt（每个步骤的 confirm 中断）承担，
        // 用户响应经 resolveInterrupt 回流 LLM 重新推理（决策①，§4.6.3）。
        for await (const event of agent.executePlan(message, plan)) {
          if (event.type === "context_info") {
            const meta = event.metadata || {};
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
          if ((event as any).type === "done" && (event as any).cancelled) roundOutcome = "cancelled";
          await this.processAgentEvent(sessionId, event, assistantMsg);
        }
      } else {
        for await (const event of agent.run(message)) {
          if (event.type === "context_info") {
            const meta = event.metadata || {};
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
          if ((event as any).type === "done") {
            if ((event as any).cancelled) roundOutcome = "cancelled";
            // #26/#31 排序修复：前端一收到 done 就关闭 WS，故「简单任务」徽标与「本轮总结」一律在 done
            // **之前**发出；**取消时也发总结**（#31 结果报告须覆盖取消），并在总结里标注终态。
            if (isSimpleTask && !(event as any).cancelled) {
              this.emit("agentEvent", sessionId, { type: "task_simple", label: "简单任务已完成" } as WSMessage);
            }
            await emitRoundSummaryOnce();
          }
          await this.processAgentEvent(sessionId, event, assistantMsg);
        }
      }
    } catch (runErr) {
      // #31-③-1：执行**异常中断**也必须产出「结果报告」，否则用户只看到报错、没有任何收尾概览。
      roundOutcome = "error";
      console.error("[AgentService] 本轮执行异常，仍将生成结果报告:", runErr);
      await emitRoundSummaryOnce();
      throw runErr;
    } finally {
      // 计划路径兜底：经典路径已在 done 前发出（见上），once 守卫保证不重复、不晚发丢包。
      try {
        await emitRoundSummaryOnce();
      } catch {
        /* 非致命 */
      }
      const mgr = this.getSessionMgr();
      if (mgr) {
        mgr.updateMessage(sessionId, assistantMsg.id, assistantMsg.content, assistantMsg.toolResults);
      }
      this.activeAgents.delete(sessionId);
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
  /**
   * 问题1：轮末真正调用大模型生成本轮对话的结构化总结（core.AgentLoop.summarizeRound），
   * 经 WS 下发 round_summary 事件，前端写入逐轮容器渲染汇总卡（替代 Web 侧本地拼接）。
   */
  /**
   * #34 构建完整工具注册表（runAgent 与「工具能力清单」共用，避免两处各维护一份工具清单）。
   *
   * @returns 已注册全部工具的 ToolRegistry
   */
  private async buildToolRegistry(): Promise<any> {
    const registry = new ToolRegistry();
    // 注册基础工具
    const { createFileTools, createSearchTools, createGitTools, createWebTools } = await import("@ai-tool/core");
    const { createProcessTools, createProjectTools } = await import("@ai-tool/core");
    const { createGitExtendedTools } = await import("@ai-tool/core");
    const { createTaskTools } = await import("@ai-tool/core");
    const { createEnvCheckTool, previewTool } = await import("@ai-tool/core");
    const { createCodeGenTools } = await import("@ai-tool/core");
    const { createBrowserTools, createImageTools } = await import("@ai-tool/core");
    // #33 用户交互：ask_user（Agent 执行中主动向用户提问，choice/input 中断）
    const { createAskUserTools } = await import("@ai-tool/core");
    registry.registerAll(createFileTools());
    registry.registerAll(createSearchTools());
    registry.registerAll(createGitTools());
    registry.registerAll(createWebTools());
    registry.registerAll(createProcessTools());
    registry.registerAll(createProjectTools());
    registry.registerAll(createGitExtendedTools());
    registry.registerAll(createTaskTools());
    registry.registerAll(createAskUserTools());
    registry.registerAll(createEnvCheckTool());
    registry.register(previewTool);
    registry.registerAll(createCodeGenTools());
    // 问题6/§4.6.2：浏览器抽取 + 图片处理工具
    registry.registerAll(createBrowserTools());
    registry.registerAll(createImageTools());
    if (bashTool) {
      registry.register(bashTool);
    }
    // P4 偏好沉淀 / 记忆 pin：注册 user_preference 工具（闭包持有 SessionManager）
    const { createPreferenceTool } = await import("@ai-tool/core");
    const sm = this.getSessionMgr();
    if (sm) {
      registry.register(createPreferenceTool(sm));
    }
    return registry;
  }

  /**
   * #34 工具能力清单（供前端「Agent 能做什么」面板展示）。
   *
   * @returns 各工具的名称 / 描述 / 风险等级 / 是否需授权
   */
  async getToolCatalog(): Promise<
    Array<{ name: string; description: string; riskLevel: string; requiresApproval: boolean }>
  > {
    try {
      const registry = await this.buildToolRegistry();
      const names: string[] = typeof registry.listNames === "function" ? registry.listNames() : [];
      return names
        .map((name) => {
          const tool = registry.get(name);
          return {
            name,
            description: tool?.definition?.function?.description || "",
            riskLevel: (tool?.riskLevel as string) || "safe",
            requiresApproval: !!tool?.requiresApproval,
          };
        })
        .sort((a, b) => a.name.localeCompare(b.name));
    } catch {
      return [];
    }
  }

  private async emitRoundSummary(
    sessionId: string,
    agent: any,
    assistantId: string,
    outcome: "done" | "cancelled" | "error" = "done",
  ): Promise<void> {
    if (!agent || typeof agent.summarizeRound !== "function") return;
    const round = typeof agent.currentRound === "function" ? agent.currentRound() : 1;
    // #31：把终态透传给 core，让总结如实措辞（取消/中断不谎报"已完成"）
    const summary = await agent.summarizeRound(round, outcome);
    this.emit("agentEvent", sessionId, {
      type: "round_summary",
      messageId: assistantId,
      round,
      summary,
    } as WSMessage);
  }

  private async processAgentEvent(sessionId: string, event: any, assistantMsg: StoredMessage): Promise<void> {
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
      // H1（§18.6.1）：透传取消标记，否则被末尾通用 wsMsg 丢弃，前端无法区分「取消」与「正常完成」
      cancelled: event.cancelled,
    };

    // 能力 B：Agent 循环轨迹 — 落库 agent_trace 并转发给前端（独立分支，避免被末尾通用 wsMsg 丢弃 entry）。
    if (event.type === "trace") {
      try {
        const mgr = this.getSessionMgr();
        if (mgr && typeof mgr.appendTrace === "function" && event.entry) {
          mgr.appendTrace(event.entry);
        }
      } catch {
        /* persistence best-effort */
      }
      this.emit("agentEvent", sessionId, { type: "trace", entry: event.entry } as WSMessage);
      return;
    }

    if (event.type === "text") {
      assistantMsg.content += event.content || "";
    } else if (event.type === "tool_end") {
      if (!assistantMsg.toolResults) assistantMsg.toolResults = [];
      const currentStep = this.sessionCurrentStep.get(sessionId);
      const result = event.result;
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

          const existingStep = mgr.getTaskSteps(currentStep.planId).find((s: any) => s.id === currentStep.stepId);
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
      } as WSMessage);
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
        ? `任务计划 (共 ${event.steps.length} 步):\n${event.steps.map((s: TaskPlanStep, i: number) => `  ${i + 1}. ${s.title || s.description}`).join("\n")}`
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
      } as WSMessage);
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
      } as WSMessage);
      try {
        const mgr = this.getSessionMgr();
        if (mgr && event.stepId) {
            mgr.updateTaskStep(event.stepId, {
              status: event.status,
              resultSummary: event.result || event.detail || undefined,
              startedAt: event.status === 'running' ? new Date().toISOString() : undefined,
              completedAt: (event.status === 'completed' || event.status === 'failed')
                ? new Date().toISOString() : undefined,
            });
          if (event.planId && event.stepIndex !== undefined) {
            mgr.updateTaskPlan(event.planId, { currentStepIndex: event.stepIndex });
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
      } as WSMessage);

      // 发送暂停文本
      this.emit("agentEvent", sessionId, {
        type: "text",
        content: `任务暂停: ${event.message || event.reason || "等待处理"}`,
      } as WSMessage);

      return;
    }

    // 统一中断-恢复（HITL，决策①，§4.6）：转发 interrupt 给前端 InterruptCard，
    // 并落 task_interrupts(pending) 供回放/审计（resolve 时再更新为 resolved）。
    if (event.type === "interrupt") {
      this.emitInterruptToClient(sessionId, event);
      return;
    }

    if (event.type === "task_done") {
      // G4 结构化总结（§4.1.3）：先 await Evaluator 再组装 TaskSummary，替代旧「先 emit 后丢弃评估」逻辑
      const stepsMap = this.sessionSteps.get(sessionId);
      const intent = this.sessionIntents.get(sessionId);
      const stepsList = stepsMap && stepsMap.size > 0
        ? Array.from(stepsMap.entries()).map(([id, step], idx) => ({
            index: idx,
            id,
            description: step.detail || `Step ${id}`,
            status: (step.status === 'completed' ? 'completed'
                  : step.status === 'failed' ? 'failed' : 'skipped') as 'completed' | 'failed' | 'skipped',
          }))
        : [];
      const total = stepsList.length;
      const succeeded = stepsList.filter(s => s.status === 'completed').length;
      const failed = stepsList.filter(s => s.status === 'failed').length;
      const skipped = total - succeeded - failed;

      let goalAchieved = failed === 0;
      const evalSuggestions: string[] = [];
      if (Evaluator && intent && total > 0) {
        const configKey = this.sessionConfigKeys.get(sessionId);
        const provider = configKey ? this.providerCache.get(configKey) : null;
        if (provider) {
          try {
            const evaluator = new Evaluator(provider, { maxAutoIterations: 3, autoSuggestEnabled: true });
            const evalResult = await evaluator.evaluate(
              { goalAchieved, steps: stepsList, summary: { succeeded, failed, skipped } },
              { goal: intent.goal, scope: { riskLevel: (intent.riskLevel || 'medium') }, constraints: [], missingInfo: [], files: [], operations: [] },
              0,
            );
            goalAchieved = evalResult.goalAchieved;
            if (evalResult.suggestions) evalSuggestions.push(...evalResult.suggestions);
          } catch { /* evaluator best-effort */ }
        }
      }

      // 前导本轮目标，让最终总结是「本轮对话总结」而非单纯步数（用户反馈 #14）
      const goalLine = intent?.goal ? `本轮目标：${intent.goal}。` : "";
      // 用户反馈：总结不能只报「N 步/完成 N」，必须带上各步的**实质结果**（做了什么、产出什么），
      // 才能回答用户的问题。这里把已完成/失败的步骤描述压缩为要点，供 overview 直接呈现。
      const doneSteps = stepsList.filter((s) => s.status === 'completed').map((s) => s.description);
      const failedSteps = stepsList.filter((s) => s.status === 'failed').map((s) => s.description);
      const substance = doneSteps.length
        ? `已完成：${doneSteps.slice(0, 6).join('；')}${doneSteps.length > 6 ? ` 等 ${doneSteps.length} 项` : ''}。`
        : '';
      const failedLine = failedSteps.length
        ? `未完成：${failedSteps.slice(0, 4).join('；')}${failedSteps.length > 4 ? ` 等 ${failedSteps.length} 项` : ''}。`
        : '';
      const countLine = `（共 ${total} 步，完成 ${succeeded}${failed ? `，失败 ${failed}` : ''}${skipped ? `，跳过 ${skipped}` : ''}）`;
      const overviewText = goalAchieved
        ? `${goalLine}${substance}${countLine}`
        : `${goalLine}未能全部达成。${substance}${failedLine}${countLine}`;
      const summary: TaskSummary = {
        overview: overviewText,
        stats: { total, done: succeeded, failed, skipped },
        sections: [
          ...stepsList.map((s) => ({
            severity: (s.status === 'failed' ? 'critical' : s.status === 'skipped' ? 'minor' : 'ok') as 'critical' | 'major' | 'minor' | 'ok',
            title: s.description,
            detail: s.status === 'completed' ? '已完成' : s.status === 'failed' ? '执行失败' : '已跳过',
          })),
          ...evalSuggestions.map((sug) => ({ severity: 'major' as const, title: '改进建议', detail: sug })),
        ],
        // #31：结果报告 — 「待你决策」复用评估建议；并标注终态（completed→done / cancelled / failed）
        decisions: evalSuggestions.length ? evalSuggestions : undefined,
        outcome: event.status === 'cancelled' ? 'cancelled' : (event.status === 'completed' ? 'done' : 'error'),
      };

      // 兼容旧端：仍以 SUMMARY 文本标记下发（用 overview 文本）
      this.emit("agentEvent", sessionId, {
        type: "text",
        content: `\n\u2063SUMMARY\u2063\n${summary.overview}`,
      } as WSMessage);

      this.emit("agentEvent", sessionId, {
        type: "task_done",
        planId: event.planId,
        status: event.status,
        summary,
      } as WSMessage);

      // 落库供刷新回放（验收 #5）
      try {
        const mgr = this.getSessionMgr();
        if (mgr && event.planId) {
          mgr.updateTaskPlan(event.planId, {
            status: event.status === 'completed' ? 'completed' :
                    event.status === 'cancelled' ? 'cancelled' : 'failed',
            completedAt: new Date().toISOString(),
            summaryText: JSON.stringify(summary),
          });
        }
      } catch (e) { /* persistence is best-effort */ }

      // 清理会话级临时状态
      this.sessionSteps.delete(sessionId);
      this.sessionIntents.delete(sessionId);
      this.sessionCurrentStep.delete(sessionId);
      this.sessionStepTitles.delete(sessionId);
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

    // L2（§18.6.10）：深度思考事件透传 phase/stepId/planId，否则会被末尾的通用 wsMsg 丢弃这些字段，
    // 导致前端无法把步骤推理归到对应步骤节点。plan 阶段 thinking 由 Web 合成（phase='plan'，无 stepId）。
    if (event.type === "thinking") {
      wsMsg.phase = event.phase;
      wsMsg.stepId = event.stepId;
      wsMsg.planId = event.planId;
    }

    // 协议预留事件透传（§5.1.1）：core 暂未 emit，但若 emit 需把专属字段带透给前端，
    // 否则会被末尾通用 wsMsg 丢弃。一次覆盖 subtask_* / tool_params_delta / tool_progress / cost_update / stuck_warning。
    if (event.type === "subtask_start" || event.type === "subtask_end") {
      wsMsg.subtaskId = event.subtaskId;
      wsMsg.parentStepId = event.parentStepId;
      wsMsg.name = event.name;
      wsMsg.summary = typeof event.summary === "string" ? event.summary : wsMsg.summary;
      wsMsg.depth = event.depth;
      wsMsg.status = event.status;
    } else if (event.type === "tool_params_delta") {
      wsMsg.toolCallId = event.toolCallId;
      wsMsg.delta = event.delta;
    } else if (event.type === "tool_progress") {
      wsMsg.toolCallId = event.toolCallId;
      wsMsg.stdout = event.stdout;
      wsMsg.stderr = event.stderr;
      wsMsg.exitCode = event.exitCode;
      wsMsg.linesEmitted = event.linesEmitted;
    } else if (event.type === "cost_update") {
      wsMsg.inputTokens = event.inputTokens;
      wsMsg.outputTokens = event.outputTokens;
      wsMsg.estimatedCostUsd = event.estimatedCostUsd;
      // P0 用量统计：按相邻增量持久化到 usage_stats（后端累加），供 /api/stats 聚合。
      // AgentLoop 已改为「每次运行重置累计」，故同一运行内 cost_update 单调增；跨运行首条会归零，
      // 此时 delta 为负 → 跳过并刷新基线，避免把上一运行的累计重复计入本会话。
      try {
        const inT = event.inputTokens || 0;
        const outT = event.outputTokens || 0;
        const cost = event.estimatedCostUsd || 0;
        const last = this.lastCostSnapshot.get(sessionId);
        const dIn = last ? Math.max(0, inT - last.in) : inT;
        const dOut = last ? Math.max(0, outT - last.out) : outT;
        const dCost = last ? Math.max(0, cost - last.cost) : cost;
        this.lastCostSnapshot.set(sessionId, { in: inT, out: outT, cost });
        if (dIn > 0 || dOut > 0 || dCost > 0) {
          const agent = this.activeAgents.get(sessionId) || this.sessionAgentMap.get(sessionId);
          const model =
            (agent && typeof agent.getModel === "function" ? agent.getModel() : undefined) || "unknown";
          const mgr = this.getSessionMgr();
          if (mgr && typeof mgr.addUsage === "function") {
            mgr.addUsage(sessionId, model, dIn, dOut, dCost);
          }
        }
      } catch {
        /* 用量统计失败不致命 */
      }
    } else if (event.type === "stuck_warning") {
      wsMsg.stepId = event.stepId;
      wsMsg.stuckSeconds = event.stuckSeconds;
      wsMsg.message = event.hint;
    } else if (event.type === "file_changed") {
      // §6.3/§6.10:core 已算好 unified diff，原样透传供 Inline Diff 逐条 accept/reject
      wsMsg.path = event.path;
      wsMsg.operation = event.operation;
      wsMsg.oldContent = event.oldContent;
      wsMsg.newContent = event.newContent;
      wsMsg.diff = event.diff;
      wsMsg.additions = event.additions;
      wsMsg.deletions = event.deletions;
    }

    // §10.4 层2 重放:持久化原始事件流（思考流重放用）
    try {
      const mgr = this.getSessionMgr();
      mgr?.appendAgentEvent?.(sessionId, event.type, stripBigFields(event));
    } catch { /* 非关键 */ }

    this.emit("agentEvent", sessionId, wsMsg);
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
    }
    this.activeAgents.delete(sessionId);
    // F1/F2: 清本会话精确引用；注册表槽位仅在该目录无其他会话在用时释放。
    // §18.6.4 H4 目的：丢弃被中断的半完成 AgentLoop(含残缺 tool_call)，使其下次运行重建；
    // 但若同目录另有会话在用则保留注册表缓存,不误伤他人(F2 约束优先)。
    this.sessionAgentMap.delete(sessionId);
    const projPath = this.sessionProjectMap.get(sessionId);
    if (projPath && this.sessionsSharingProject(projPath, sessionId) === 0) {
      this.agentRegistry.release(projPath);
    }
    this.contextComposers.delete(sessionId);
    // 清除在途 Promise,确保下次 runAgent 能新建实例
    this.runPromises.delete(sessionId);
    // RES-4：取消时一并清空排队消息与在途消息记录，避免取消后仍续跑
    this.messageQueue.delete(sessionId);
    this.currentMessage.delete(sessionId);
  }

  /**
   * 单步重跑（§6.7 ↻）：同参重跑某工具，独立产出事件流推给前端。
   * 复用运行中的 AgentLoop.runSingleTool（含 HITL 授权与文件改动回调），不消耗 LLM。
   */
  async rerunTool(sessionId: string, toolName: string, params: Record<string, unknown>): Promise<void> {
    const agent: any = this.activeAgents.get(sessionId);
    if (!agent || typeof agent.runSingleTool !== "function") {
      this.emit("agentEvent", sessionId, { type: "error", content: "当前没有可重跑的运行实例" } as WSMessage);
      return;
    }
    const transientMsg: any = { id: `rerun-${Date.now()}`, role: "assistant", content: "", toolResults: [] };
    try {
      for await (const event of agent.runSingleTool(toolName, params)) {
        await this.processAgentEvent(sessionId, event, transientMsg);
      }
    } catch (e: any) {
      this.emit("agentEvent", sessionId, { type: "error", content: `重跑失败: ${e?.message || e}` } as WSMessage);
    }
  }
}

/** 全局单例：所有路由/WS 共享同一个 AgentService 实例。 */
export const agentService = new AgentService();
