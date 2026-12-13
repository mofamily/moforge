/**
 * Agent service。
 *
 * 导出符号：cosineSimilarity, mapContextUsage, mapContextHint, AgentService, agentService。
 */
import { EventEmitter } from "events";
import type { WSMessage } from "../types/index.js";
// 静态类型导入（core 已 build 出 dist + .d.ts，web 通过 workspace 软链解析；仅类型，运行时不强依赖）
import type { TaskStep, PlanStep, TaskPlanStep, TaskSummary } from "@moforge/core";
// Agent 注册表（§3.1）：按目录索引 AgentLoop，替代散落的 new AgentLoop / sessionAgents Map
import { SingleAgentRegistry, normalizeProjectPath } from "@moforge/core";
import { logger } from "../logger.js";
import { loadConfig, saveConfig } from "../routes/config.js";

/** planner 的 TaskStep.safety.level('safe'|'caution'|'danger') → PlanStep.safety('safe'|'risky'|'dangerous') */
import type { ContextInfoMeta, AttachmentMeta, StoredMessage, RunAgentConfig, QueuePolicy } from "./agent-service-types";
export type { ContextInfoMeta, AttachmentMeta, StoredMessage, RunAgentConfig, QueuePolicy } from "./agent-service-types";
/**
 * 将 planner 的 TaskStep.safety.level('safe'|'caution'|'danger') 归一为 PlanStep.safety('safe'|'risky'|'dangerous')。
 * @param level TaskStep 安全等级字符串
 * @returns PlanStep 安全等级
 */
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

/** 以下均为核心包（@moforge/core）按需懒加载的模块引用，避免服务端启动即强依赖。 */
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
let OllamaEmbeddingProvider: any = null;
let LLM_PROVIDERS: any = null;
let getSessionManagerFn: any = null;
let bashTool: any = null;

/**
 * 懒加载核心包（@moforge/core）并缓存其导出。
 *
 * 在服务首次需要时才 import，降低启动耦合；已加载过则直接返回。
 */
async function loadCore() {
  if (AgentLoop) return;
  const core = await import("@moforge/core");
  AgentLoop = core.AgentLoop;
  createProviderFn = core.createProvider;
  ToolRegistry = core.ToolRegistry;
  RagService = core.RagService;
  OpenAIEmbeddingProvider = core.OpenAIEmbeddingProvider;
  // OllamaEmbeddingProvider 为 #77 Phase1 新增导出，dist 未重建前类型中不存在，走 any 边界（与 anyCore 一致）
  OllamaEmbeddingProvider = (core as any).OllamaEmbeddingProvider;
  LLM_PROVIDERS = core.LLM_PROVIDERS;
  getSessionManagerFn = core.getSessionManager;
  bashTool = core.bashTool;
  // 以下符号可能未全部在 @moforge/core 的公开类型中导出，统一经一次 any 边界取整模块（§7①：动态导入边界仅此一处）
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

// #103 续：在途 run 状态上报硬上限——超过此时长仍不落定（如 LLM 流挂死导致 guardedRun 悬置）
// 不再对外报「运行中」，防止前端每次打开该会话都进入「加载中 → 已结束」假运行窗口。仅影响报告口径，不强行中止 core 循环。
const RUN_ZOMBIE_IDLE_MS = 10 * 60 * 1000;

/** #107：planner 安全词表（safe/caution/danger，另有遗留 moderate）→ DB CHECK 词表（safe/risky/dangerous）。
 * agent-loop 运行路径已做 moderate→risky 归一；落库前不归一会导致单步违规令整批 steps 事务回滚（36 步全灭、计划空挂 running）。 */
function normalizePlanSafety(level: unknown): "safe" | "risky" | "dangerous" {
  const v = String(level || "").toLowerCase();
  if (v === "danger" || v === "dangerous" || v === "high") return "dangerous";
  if (v === "caution" || v === "moderate" || v === "medium" || v === "risky") return "risky";
  return "safe";
}

/** context_info 事件的元数据（来自 core ContextComposer.compose().metadata）。 */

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
    // #58:实测用量与校准状态透传（undefined 时 JSON 序列化自动省略，前端按估算口径兜底）
    measured: meta.measured,
    calibration: meta.calibration,
  };
}

/**
 * 将 core 的 context_info 元数据映射为前端「已引用 X 轮历史」提示（P1-4 / P2-7）。
 */
export function mapContextHint(meta: ContextInfoMeta) {
  const n = (meta.turnsRetrieved?.length) || 0;
  const bd = meta.tokenBreakdown || {};
  return {
    label: `已引用 ${n} 轮历史`,
    topics: meta.topicsReferenced || [],
    turnCount: n,
    keyFactCount: 0,
    // #1209-4：旧 hint 只有 RAG 召回轮次；未启用 RAG 时恒为 0，用户误以为「上下文全 0」。
    // 历史窗口消息数 / token 是另一口径，一并下发让前端分开展示。
    recentCount: bd.memoryItems ?? bd.memoryTurns ?? 0,
    historyTokens: bd.recentMessages ?? 0,
    systemTokens: bd.systemPrompt ?? 0,
  };
}

/** 多模态附件（图片/视频/音频）在消息中的引用元数据，供历史回放渲染缩略图。 */

/** 持久化到会话中的一条消息（含工具调用与结果），是 Agent 与对话历史的统一载体。 */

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

/**
 * 生成运行配置的稳定指纹键：拼接 providerId|model|baseURL|apiKey 哈希|执行模式，用于缓存/去重判定。
 * @param config 运行配置（providerId / apiKey / model / baseURL / execution）
 * @returns 配置指纹字符串
 */
function makeConfigKey(config: {
  providerId: string;
  apiKey: string;
  model: string;
  baseURL: string;
  execution?: { mode?: string };
  reasoningEffort?: string;
  // #1209-11：这三个值在 AgentLoop 构造时固化，改设置后必须重建实例才生效
  toolTimeout?: number;
  maxTurns?: number;
  summaryMaxTokens?: number;
  // #1210：请求体预览上限构造期固化，改后必须重建实例
  traceBodyPreviewMaxChars?: number;
}): string {
  // 思考强度入键：切档位要重建会话实例，否则新档位永远不会生效
  return `${config.providerId}|${config.model}|${config.baseURL}|${shortHash(config.apiKey)}|${config.execution?.mode || "auto"}|${config.reasoningEffort || ""}|${config.toolTimeout ?? 120}|${config.maxTurns ?? 30}|${config.summaryMaxTokens ?? ""}|${config.traceBodyPreviewMaxChars ?? ""}`;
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

/** RES-4：同会话在途时排队的待执行消息（按队列策略串行/优先级/丢弃/拒绝，避免并发消息静默丢弃）。 */
/** §3.1 队列策略枚举：serial=FIFO / drop_oldest=满则丢最早 / priority=按优先级 / reject=满则拒绝。 */
/** 每会话队列配置（策略 + 容量上限）。 */
interface SessionQueueConfig {
  policy: QueuePolicy;
  maxQueue: number;
}
/** 队列中的元素（在 RES-4 的 QueuedRun 基础上补 priority / enqueuedAt，支撑优先级出队与 L1 去重）。 */
interface QueueItem {
  message: string | { type: string; text?: string; image_url?: { url: string } }[];
  config: RunAgentConfig;
  /** 优先级（数值越大越先出队）；默认 0 */
  priority: number;
  /** 入队时间戳（同优先级按先入先出） */
  enqueuedAt: number;
}

/**
 * #117：回退到对话 Provider 时各渠道的默认 embedding 模型。
 * 此前回退分支盲用 text-embedding-3-small，在 qwen/dashscope 渠道必然 404（静默失败）→ 召回恒 0。
 */
const FALLBACK_EMBED_MODEL: Record<string, string> = {
  qwen: "text-embedding-v3",
  zhipu: "embedding-3",
  openai: "text-embedding-3-small",
  _default: "text-embedding-3-small",
};
/** #120：各默认向量模型的输出维度（随渠道自动同步时使用）。 */
const FALLBACK_EMBED_DIM: Record<string, number> = {
  "text-embedding-v3": 1024,
  "embedding-3": 2048,
  "text-embedding-3-small": 1536,
};
/**
 * #121-e：判断是否为「可作为真实凭据使用」的 Key——非空且非掩码（掩码格式 "***"/"****xxxx"，
 * 与 routes/config 的 isMaskedKey 同口径）。历史写盘事故可能把掩码固化进磁盘，
 * 自动配置/回退判定必须把掩码视为「无 Key」，否则假 Key 会阻断自动配置并静默 401。
 */
function isRealEmbedKey(k: unknown): boolean {
  const v = String(k || "").trim();
  if (!v) return false;
  if (v === "***" || v === "ollama") return false;
  if (v.startsWith("****")) return false;
  return true;
}

export class AgentService extends EventEmitter {
  /** #1209-4：服务端事件全局序号。前端执行流按此排序，避免 trace 迟到导致工具排在模型调用之前。 */
  private eventSeq = 0;

  /**
   * #1210 审查 P0：统一注入事件序号。
   * 此前 42 处 emit 中仅 4 处带 seq，前端 restoreOrder 的 every(seq is number) 守卫必然失败，
   * 导致「trace 迟到 → 工具排在模型调用前」的排序修复整体落空。
   * 覆写 emit：所有 agentEvent 消息在发出前补 seq（已显式带 seq 的保持不变），一处覆盖全部 emit 点。
   * 覆写在 AgentService 层而非每个 WS handler，避免多客户端连同一会话时各 handler 重复取号。
   */
  emit(event: string | symbol, ...args: any[]): boolean {
    if (event === "agentEvent" && args.length >= 2) {
      const msg = args[1];
      if (msg && typeof msg === "object" && typeof msg.seq !== "number") {
        msg.seq = ++this.eventSeq;
      }
    }
    return super.emit(event, ...args);
  }
  /** 当前正在运行（活跃）的 Agent 实例，按 sessionId 索引。 */
  private activeAgents = new Map<string, any>();
  /** P1-3：正处于「取消中」的会话集合；cancelAgent 保留 runPromises 以避免旧 run 未落定时被误判为无在途。 */
  private cancellingSessions_ = new Set<string>();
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
  /** #115-6：各会话在途 run 最近一次事件活动时间——僵尸判定按「无事件时长」而非总时长：
   * 长跑但事件不断（含心跳）= 活的；静默超阈值（LLM 流挂死等）= 僵尸。避免误杀合法超长回合（实测存在 31min+）。 */
  private runLastActivityAt = new Map<string, number>();
  /** RES-4：同会话在途时的消息队列，按队列策略（serial/priority/drop_oldest/reject）续跑。 */
  private messageQueue = new Map<string, QueueItem[]>();
  /** RES-4：当前在途请求的用户消息，用于重连复用时去重（相同消息直接复用而非重复执行）。 */
  private currentMessage = new Map<string, string | { type: string; text?: string; image_url?: { url: string } }[]>();
  /** §3.1 队列策略：每会话生效的队列配置（策略 + 容量上限），默认 serial / 10。 */
  private queueConfigs = new Map<string, SessionQueueConfig>();
  /** §3.1 L1 去重：每会话排队中消息的 JSON 指纹集合（与 messageQueue 同步维护，避免重复入队）。 */
  private queuedKeys = new Map<string, Set<string>>();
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
  /** #77 Phase3：embedder 连通性探测结果（connected/degraded/error/unconfigured） */
  private embeddingStatus: any = { configured: false, status: "unconfigured" };
  /** #231/P09：自定义厂商无向量模型时的可解释原因（getter 会优先展示它） */
  private unsupportedEmbedReason = "";
  /** #77 Phase3：构造 provider 时解析出的 Embedding 元信息，供探测/状态展示复用 */
  private embeddingMeta: any = null;
  /** #77 Phase4：当前工作区路径（索引用） */
  private workspacePath: string = "/workspace";
  /** 是否已初始化（RAG 等只初始化一次）。 */
  private initialized_ = false;
  /** P1-4：初始化在飞 promise 按「工作区」分桶（单飞锁），避免并发多工作区互相抢占/重建全局 ragService 导致索引串味。 */
  private initPromises_: Map<string, Promise<void>> = new Map();
  /** P1-4：每个工作区独立的 ragService 实例（原全局单例改为多实例，按工作区分桶）。 */
  private ragServices_: Map<string, any> = new Map();
  /** 挂起的中断元数据（mask 等），用于 resolve 时按凭证脱敏落库（§4.1.4 / §6）。 */
  private pendingInterruptMeta = new Map<string, { mask: boolean; planId?: string; stepId?: string; kind: string; title?: string; message?: string; options?: Array<{ id: string; label: string }>; questions?: any[]; total?: number }>();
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
  /** #254（扫描 P1-4）：正文增量落库节流点。进程崩溃时最多丢 5 秒/4000 字，而不是整轮正文。 */
  private lastAssistantContentPersist = new Map<string, { at: number; len: number }>();

  /** 延迟获取会话管理器（core 懒加载后才可用）。 */
  private getSessionMgr(): any {
    if (!this.sessionManager && getSessionManagerFn) {
      this.sessionManager = getSessionManagerFn();
    }
    return this.sessionManager;
  }

  /**
   * #254（扫描 P1-4）：把累积中的助手正文增量写回 SQLite。
   * 旧实现只在 run finally 里写一次，服务端进程中途崩溃 = 整轮正文全丢。
   * 节流策略：距上次 ≥5s 或正文新增 ≥4000 字才写；终态 force=true 必写全量。
   */
  private persistAssistantContentThrottled(
    sessionId: string,
    assistantMsg: { id: string; content: string; toolResults?: any[]; toolCalls?: any[] },
    force = false,
  ): void {
    const mgr = this.getSessionMgr();
    if (!mgr || !assistantMsg?.id) return;
    const now = Date.now();
    const prev = this.lastAssistantContentPersist.get(sessionId);
    const delta = prev ? assistantMsg.content.length - prev.len : assistantMsg.content.length;
    if (!force && prev && now - prev.at < 5000 && delta < 4000) return;
    try {
      mgr.updateMessage(sessionId, assistantMsg.id, assistantMsg.content, assistantMsg.toolResults, assistantMsg.toolCalls);
      this.lastAssistantContentPersist.set(sessionId, { at: now, len: assistantMsg.content.length });
    } catch (err) {
      // 非致命：终态 finally 仍会再写一次；这里只保证失败可见。
      logger.warn("agent", "助手正文增量落库失败（终态将重试）", err);
    }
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
      const config = loadConfig();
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
      return raw.map((m: any) => {
        const atts = mgr.getAttachments(sessionId, m.id) as any[] | undefined;
        const attachments = atts && atts.length
          ? atts.map((a: any) => ({ id: a.id, kind: a.kind, mime: a.mime, ext: a.ext, url: `/api/chat/attachment/${a.id}` }))
          : undefined;
        return {
          id: m.id || crypto.randomUUID(),
          role: m.role as StoredMessage['role'],
          content: typeof m.content === 'string' ? m.content : JSON.stringify(m.content || ''),
          toolCalls: m.tool_calls || undefined,
          toolResults: m.toolResults || undefined,
          attachments,
          timestamp: m.timestamp || Date.now(),
        };
      });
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
    // #4 修复：工作区感知初始化。未传或仍是占位 /workspace 时沿用已初始化的工作区
    // （guardedRun 会传入真实 projectPath）；传入的真实工作区与当前不一致时重建 RAG
    // （向量库按目录隔离在 <workspace>/.moforge/rag，旧 .aitool/rag 回退），避免多项目/切换目录后索引落错目录。
    const ws = workspacePath && workspacePath !== "/workspace" ? workspacePath : this.workspacePath;
    // #232 审核修正：unsupportedEmbedReason 只在「自定义厂商无向量模型映射」时被写入，
    // 旧代码从不清零 → 用户改回内置厂商后，getRagStatus().reason 仍返回**过期**的归因，
    // 且因为读取顺序是 `unsupportedEmbedReason || embeddingStatus.reason`，
    // 它还会**遮蔽**真实状态（探测成功时 embeddingStatus.reason 已被置为 undefined）。
    // 这里在每次初始化求值前清零，保证 reason 只反映当前配置。
    this.unsupportedEmbedReason = "";
    // #121-d：语义召回总开关（设置→语义检索「语义召回」）——放在单飞锁之前动态判断：
    // 关闭时直接返回（不缓存 init promise、不置 initialized_），因此「关→开」在进程内
    // 下一次 initialize 调用（下一条消息触发）即重新走完整初始化，无需重启；
    // 「开→关」同样立即停用（不再新建/复用 ragService，语义检索降级为空）。
    // undefined 视为开启（兼容旧配置）。
    try {
      if ((loadConfig() as any)?.embedding?.enabled === false) return;
    } catch { /* 配置读取失败按开启处理，走原初始化降级链路 */ }
    // P1-4：把「单飞锁」改为按工作区分桶。AgentService 单例下，不同会话可能对应不同工作区，
    // 原全局 initPromise_ 会让后到的工作区复用先到者的初始化（全局 ragService 被反复重建/串味），
    // 并发多工作区时彼此用错索引。改为 `initPromises_`(Map<ws, Promise>) + `ragServices_`(Map<ws, RagService>)。
    const existing = this.initPromises_.get(ws);
    if (existing) {
      await existing;
    }
    // 该工作区已拥有独立 ragService → 直接复用，并把全局别名指向它（供未传 ws 的同步调用兜底）
    if (this.ragServices_.has(ws)) {
      this.ragService = this.ragServices_.get(ws);
      this.workspacePath = ws;
      return;
    }
    const run = async () => {
      if (this.ragServices_.has(ws)) {
        this.ragService = this.ragServices_.get(ws);
        this.workspacePath = ws;
        return;
      }
      this.workspacePath = ws;
      await loadCore();
      if (RagService && (OpenAIEmbeddingProvider || OllamaEmbeddingProvider)) {
      try {
        let embBaseURL = "https://api.deepseek.com/v1";
        let embApiKey = "";
        let embProviderName = "";
        let embModel: string | undefined = undefined;
        let embCfg: any = null;
        // #99：统一使用 web 配置（routes/config 的 loadConfig，数组格式 + 明文落盘），
        // 不再依赖 core.configStore（Record 格式 + 加密，结构与本服务不兼容且无 loadConfig）。
        try {
          const cfg = loadConfig();
          embCfg = (cfg as any)?.embedding;
          // #119：自动配置——专用 embedding 缺 Key 且对话厂商已配 Key（且该渠道有已知向量模型）时，
          // 由服务端直接复制并落库。明文仅在服务端流转（前端只见「已配置」），与厂商页「输入后不展示」同一模式；
          // 仅在未配置状态触发一次，并写入 autoFrom 来源快照（供 #120 自动同步判定）。
          if (!(embCfg && isRealEmbedKey(embCfg.apiKey))) {
            const activeProvider = (cfg?.providers || []).find((pp: any) => pp.id === cfg?.activeProvider);
            if (activeProvider && isRealEmbedKey(activeProvider.apiKey) && FALLBACK_EMBED_MODEL[cfg.activeProvider]) {
              const wantBaseURL = String(activeProvider.baseURL || "").replace(/\/v1\/?$/, "");
              const wantModel = FALLBACK_EMBED_MODEL[cfg.activeProvider];
              cfg.embedding = {
                ...(embCfg || {}),
                enabled: true,
                baseURL: wantBaseURL,
                apiKey: activeProvider.apiKey,
                model: wantModel,
                dimension: FALLBACK_EMBED_DIM[wantModel] || (embCfg?.dimension || 1536),
                autoConfigured: true,
                autoFrom: { provider: cfg.activeProvider, baseURL: wantBaseURL, apiKey: activeProvider.apiKey, model: wantModel },
              };
              embCfg = cfg.embedding;
              try {
                saveConfig(cfg);
                logger.info("agent", `语义检索已自动配置（来源：对话厂商 ${cfg.activeProvider}，模型 ${wantModel}，维度 ${cfg.embedding.dimension}）`);
              } catch (err) {
                logger.warn("agent", "语义检索自动配置落盘失败（本次运行仍以临时回退凭据工作）", err);
              }
            }
          }
          // #120：自动同步——autoConfigured 的配置随「对话厂商切换 / Key 轮换」自动更新；
          // 用户手动改过（字段 ≠ autoFrom 快照）则完全尊重手改，不再同步。
          // 渠道无已知向量模型（如 deepseek）时跳过同步，保留原渠道凭据继续工作。
          if (embCfg && embCfg.autoFrom) {
            const af = embCfg.autoFrom;
            const activeProvider = (cfg?.providers || []).find((pp: any) => pp.id === cfg?.activeProvider);
            const wantBaseURL = String(activeProvider?.baseURL || "").replace(/\/v1\/?$/, "");
            const wantApiKey = activeProvider?.apiKey || "";
            const wantModel = FALLBACK_EMBED_MODEL[cfg?.activeProvider] || FALLBACK_EMBED_MODEL._default;
            const sourceChanged = af.provider !== cfg?.activeProvider || af.baseURL !== wantBaseURL || af.apiKey !== wantApiKey;
            const userTouched = embCfg.baseURL !== af.baseURL || embCfg.apiKey !== af.apiKey || embCfg.model !== af.model;
            if (sourceChanged && !userTouched && isRealEmbedKey(wantApiKey) && FALLBACK_EMBED_MODEL[cfg?.activeProvider]) {
              embCfg.baseURL = wantBaseURL;
              embCfg.apiKey = wantApiKey;
              embCfg.model = wantModel;
              embCfg.dimension = FALLBACK_EMBED_DIM[wantModel] || embCfg.dimension || 1536;
              embCfg.autoFrom = { provider: cfg.activeProvider, baseURL: wantBaseURL, apiKey: wantApiKey, model: wantModel };
              try {
                saveConfig(cfg);
                logger.info("agent", `语义检索配置已随对话厂商自动同步（${cfg.activeProvider} / ${wantModel}）`);
              } catch (err) {
                logger.warn("agent", "语义检索自动同步落盘失败", err);
              }
            }
          }
          // #72：优先使用独立的「语义检索」Embedding 配置（与对话模型解耦）
          // #117：专用 embedding 配置「可用」门槛 = enabled + baseURL + （有 key 或本地 ollama）；
          // 缺 key 时视为未配置 → 走对话 Provider 回退（否则空 key 必失败且静默）。
          // #232 审核修正：model 门槛**不能**套在 ollama 上 —— 本地 ollama 的向量模型名有默认值
          // （nomic-embed-text），用户常常不填 model。旧判定要求 model 非空 → ollama 落到
          // 「对话 Provider 回退」分支 → embBaseURL 被改写成**对话厂商**的地址 → ollama 向量器
          // 指向错误主机 → 嵌入必失败 → 召回恒 0（正是本轮要修的 P09 症状在 ollama 上原样复现）。
          const dedicatedUsable = !!(embCfg && embCfg.enabled && embCfg.baseURL && String(embCfg.baseURL).trim()
            && (embCfg.provider === "ollama"
              || (String(embCfg.model || "").trim() && isRealEmbedKey(embCfg.apiKey))));
          if (dedicatedUsable) {
            embBaseURL = String(embCfg.baseURL).replace(/\/+$/, "");
            embApiKey = embCfg.apiKey || "";
            embProviderName = embCfg.provider || "openai";
          } else if (cfg?.providers && cfg?.activeProvider) {
            const activeProvider = cfg.providers.find((p: any) => p.id === cfg.activeProvider) || cfg.providers[0];
            if (activeProvider) {
              // 对话 provider 的 baseURL 通常带 /v1，需剥除以免拼成 /v1/v1/embeddings（智谱走专属 /embeddings 不受影响）
              embBaseURL = String(activeProvider.baseURL || embBaseURL).replace(/\/v1\/?$/, "") || embBaseURL;
              embApiKey = activeProvider.apiKey || "";
              embProviderName = cfg.activeProvider;
              // #117：回退时 embedding 模型必须随 Provider 匹配——此前盲用 text-embedding-3-small，
              // 在 qwen/dashscope 渠道必然 404 → indexTurnMemory 静默失败 → 每轮都不入库 → 召回恒 0。
              const known = FALLBACK_EMBED_MODEL[cfg.activeProvider];
              if (known) {
                embModel = known;
              } else {
                // 自定义厂商（如 mobridge-*）没有已知向量模型：盲用 text-embedding-3-small
                // 在该渠道必然 404 → 每轮不入库 → 召回恒 0。这里显式标记不可用原因，
                // 让用户能在界面看到「为什么是 0」并可到设置里手填 embedding 模型。
                this.unsupportedEmbedReason =
                  `当前对话厂商「${activeProvider.name || cfg.activeProvider}」没有匹配的 Embedding 模型；` +
                  `请在「设置 → 语义检索」填写该渠道支持的向量模型与 API 地址，或切换到内置厂商。`;
                logger.warn("agent", "语义召回不可用：自定义厂商缺少 embedding 模型映射", this.unsupportedEmbedReason);
              }
            }
          }
        } catch { /* use defaults */ }
        // #77 Phase1：按语义检索配置的 provider 选择向量化器；ollama 走本地 /api/embed
        const useOllama = !!embCfg && embCfg.enabled && embCfg.provider === "ollama";
        if (useOllama && OllamaEmbeddingProvider) {
          // #10 修复：未显式配置维度时传 0（而非默认768），交由 RagService 在建集合前
          // 用一次探测 embed 拿到真实向量维度；避免「默认768建集合 + 真实模型维度不符」报错
          const ollamaDim = embCfg.dimension && embCfg.dimension > 0 ? embCfg.dimension : 0;
          this.embeddingProvider = new OllamaEmbeddingProvider(
            // #232 审核修正：ollama 必须用**它自己的** baseURL，不能复用共享变量 embBaseURL
            // —— 该变量在「专用配置不可用」时会被改写成对话厂商的地址。
            String(embCfg.baseURL || "").replace(/\/+$/, "") || embBaseURL,
            embCfg.model || "nomic-embed-text",
            embApiKey,
            ollamaDim,
          );
        } else if (OpenAIEmbeddingProvider) {
          // G1 修复：透传配置中的 model 与 dimension（此前 model 恒为 undefined，custom 维度恒为 1536）
          this.embeddingProvider = new OpenAIEmbeddingProvider(
            embBaseURL,
            embApiKey,
            embModel || embCfg?.model,
            embProviderName,
            embCfg?.dimension,
          );
        }
        this.ragService = new RagService({
          workspacePath: this.workspacePath,
          embeddingProvider: this.embeddingProvider,
        });
        await this.ragService.initialize();
        // #77 Phase3：记录 Embedding 元信息并探测 embedder 连通性（结果供 /api/rag/status 与设置页展示）
        this.embeddingMeta = {
          provider: embProviderName,
          model: embCfg?.model,
          // #10 修复：取探测后的真实维度（RagService.initialize 已先探测），回退到配置值
          dimension: this.embeddingProvider.dimension || embCfg?.dimension,
          baseURL: embBaseURL,
        };
        await this.probeEmbedder();
        // 问题9/§4.9：把 ragService 注入全局 MainAgent 单例，供 WorkspaceAgent 通过 mainAgent 查询/记录用户画像
        try {
          const { mainAgent } = await import("@moforge/core");
          mainAgent.setRagService(this.ragService);
        } catch { /* best-effort */ }
        // P1-4：把本工作区 ragService 收入按工作区分桶的 Map（原全局单例改为多实例）
        this.ragServices_.set(ws, this.ragService);
        // #220：安装记忆行为门禁（真开关：关闭后拦截读取与沉淀，非仅隐藏 UI）
        try {
          const { installMemoryBehaviorGates } = await import("./memory-behavior.js");
          await installMemoryBehaviorGates(this.ragService);
        } catch { /* best-effort：门禁装不上不影响主流程 */ }
      } catch (err) {
        // #117：失败不再完全静默——语义召回不可用是用户可感知的能力缺失，至少留一条可发现的日志
        const msg = err instanceof Error ? err.message : String(err);
        logger.warn("agent", "RAG/Embedding 初始化失败，语义召回将不可用（设置→语义检索可配置）", msg);
        this.embeddingStatus = {
          configured: this.embeddingStatus?.configured ?? false,
          status: "error",
          reason: `Embedding 初始化失败：${msg}。请到「设置 → 语义检索」补全模型 / API 地址 / 密钥。`,
        };
      }
    }
      this.initialized_ = true;
    };
    const p = run();
    this.initPromises_.set(ws, p);
    try {
      await p;
    } finally {
      this.initPromises_.delete(ws);
    }
  }

  // #77 Phase3：embedder 连通性探测与状态查询（public：设置页「测试连接」可重新触发）
  async probeEmbedder(): Promise<void> {
    this.embeddingProbed = true;
    if (!this.embeddingProvider) {
      this.embeddingStatus = { configured: false, status: "unconfigured" };
      return;
    }
    const meta = this.embeddingMeta || {};
    try {
      await this.embeddingProvider.embed(["__ping__"]);
      this.embeddingStatus = {
        configured: true,
        status: "connected",
        provider: meta.provider,
        model: meta.model,
        dimension: this.embeddingProvider.dimension,
        reason: undefined,
      };
    } catch (err) {
      this.embeddingStatus = {
        configured: true,
        status: "error",
        provider: meta.provider,
        model: meta.model,
        dimension: this.embeddingProvider.dimension,
        reason: err instanceof Error ? err.message : String(err),
      };
    }
  }

  /** #77 Phase3：返回 RAG / embedder 当前状态，供 GET /api/rag/status 与设置页使用 */
  /** #152：embedder 是否已探测过（GET /api/rag/status 据此自动探测） */
  embeddingProbed = false;

  getRagStatus(): any {
    return {
      configured: this.embeddingStatus.configured,
      status: this.embeddingStatus.status,
      provider: this.embeddingStatus.provider,
      model: this.embeddingStatus.model,
      dimension: this.embeddingStatus.dimension,
      reason: this.unsupportedEmbedReason || this.embeddingStatus.reason,
      hasRagService: !!this.ragService,
    };
  }

  /** #77 Phase4：手动触发代码库索引（前端「重建/增量索引」按钮调用） */
  async indexCodebase(incremental: boolean): Promise<any> {
    if (!this.ragService) {
      throw new Error("RAG 未初始化（请先在设置中启用语义检索并配置 Embedding）");
    }
    return this.ragService.indexDirectory(this.workspacePath, { forceReindex: !incremental });
  }

  /** #77 Phase5：返回全部向量集合（名称 + 文档数） */
  async getRagCollections(): Promise<any[]> {
    if (!this.ragService) return [];
    return this.ragService.listCollections();
  }

  /** #77 Phase5：返回某集合的文档列表（用于向量库可视化） */
  async getRagDocuments(name: string, limit = 50): Promise<any[]> {
    if (!this.ragService) return [];
    return this.ragService.listDocuments(name, limit);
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
 * 清理会话：先取消在途 Agent（触发中断、清空排队），再释放注册表缓存槽位（仅同目录无他用会话时），保证幂等无悬挂执行。
 * @param sessionId 待清理的会话 ID
 */
  clearSession(sessionId: string) {
    // P1-5：第一步必须先取消在途 Agent——触发 guardedRun 中断、清空排队消息与 cancelling 标志，
    // 避免「会话已删除但后台 run 仍在向后端写已删会话」的悬挂执行（跨会话串扰 / 内存泄漏）。
    this.cancelAgent(sessionId);

    // F2：清理本会话精确 agent 引用；#192：实例按会话索引，直接释放本会话槽位
    this.sessionAgentMap.delete(sessionId);
    this.agentRegistry.release(sessionId);
    this.sessionProjectMap.delete(sessionId);
    this.sessionConfigKeys.delete(sessionId);
    this.threadManagers.delete(sessionId);
    this.contextComposers.delete(sessionId);

    // P1-5：清理其余会话级运行时状态，杜绝内存泄漏与跨会话状态串扰。
    this.activeAgents.delete(sessionId);
    this.runPromises.delete(sessionId);
    this.currentMessage.delete(sessionId);
    this.queuedKeys.delete(sessionId);
    this.messageQueue.delete(sessionId);
    this.cancellingSessions_.delete(sessionId);
    this.sessionSteps.delete(sessionId);
    this.sessionIntents.delete(sessionId);
    this.sessionCurrentStep.delete(sessionId);
    this.sessionStepTitles.delete(sessionId);
    this.lastCostSnapshot.delete(sessionId);

    const mgr = this.getSessionMgr();
    if (mgr) {
      mgr.deleteSession(sessionId);
    }
  }

  /**
   * #191：删除会话的**全量**数据（DB + 向量记忆 + 运行时状态）。
   *
   * 与 clearSession 的区别：后者只负责运行时与 DB；向量集合是按 `sessions_<id>` 独立落盘的，
   * 不随 SQLite 行删除，必须显式 drop，否则磁盘持续增长、同名 id 复用时还会召回旧内容。
   *
   * @param sessionId 会话 id
   */
  async deleteSessionData(sessionId: string): Promise<void> {
    // 先取工作区：clearSession 之后 sessionProjectMap 里的映射已被清掉
    const projectPath =
      this.sessionProjectMap.get(sessionId) ||
      String(this.getSessionMgr()?.getSessionMeta(sessionId)?.projectPath || "");

    // 1) 取消在途 run、释放 agent、删除会话行（内部已含全部会话级表的清理）
    this.clearSession(sessionId);

    // 2) 向量集合：ragService 按工作区分桶，逐个尝试（幂等、失败不阻塞删除）
    const rags = new Set<any>([this.ragService, ...this.ragServices_.values()]);
    for (const rag of rags) {
      if (!rag || typeof rag.dropSessionCollection !== "function") continue;
      try {
        await rag.dropSessionCollection(sessionId);
      } catch {
        /* 向量清理失败不阻塞会话删除 */
      }
    }
    if (projectPath) {
      // 该工作区已无其他会话时，顺带清掉它的 RAG 实例缓存，避免空转占用
      const stillUsed = Array.from(this.sessionProjectMap.values()).includes(projectPath);
      if (!stillUsed) this.ragServices_.delete(projectPath);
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
        // #183：返回 0 行说明这条中断已被超时/取消写成终态 —— 这是一次迟到响应，
        // 不落库、只留日志，避免覆盖终态审计痕迹。
        const changed = mgr.resolveTaskInterrupt(interruptId, responseText);
        if (changed === 0) {
          logger.warn("agent", `迟到响应：中断 ${interruptId} 已是终态，响应未落库（不覆盖自动关闭记录）`);
        }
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
      // #61：结构化下发待执行工具名 / 脱敏入参 / 关键命令摘要，供授权卡展示「具体要执行什么」
      toolName: event.toolName,
      params: event.params,
      commandPreview: event.commandPreview,
      // #61 步骤级授权：无具体工具时下发步骤描述/预期产出/危险等级，供授权卡结构化展示
      stepPreview: event.stepPreview,
      // §4.8.2 信任渐进：core 裁决的「本次是否可记住」必须透传，否则前端只能靠 riskLevel 猜
      allowRemember: event.allowRemember,
      questions: event.questions,
      total: event.total,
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
          // #191：带上会话维度，删除会话时才能清理 run 模式的中断
          sessionId,
          planId: event.planId,
          stepId: event.stepId,
          type: event.kind,
          questions: event.questions,
          total: event.total,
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
   *
   * #258（二次审查 P1-1）：旧实现「内存 agent 不在就静默 return void」，是 #248 重试机制失效的
   * 根因——调用方 try/catch 只认异常，静默 return 被当成成功。现改为返回「是否真正处理完毕」：
   * - 内存 agent 有挂起中断 → 补发可交互卡片（进程内切会话场景，真恢复），返回 true；
   * - 内存无 agent，但 DB 有 pending 中断 → 进程重启后的孤儿态：那个 awaitInterrupt Promise
   *   已随进程消失，**无法仅凭 DB 续跑**。此时绝不发一张「点了也没人解锁」的假卡（假闭环），
   *   而是明确告知用户授权已失效并需重新发起，同时把 DB 记录收敛为 expired（避免永久 pending
   *   让 /task-state 永远 hasPending=true），返回 true（已妥善处理，无需重试）；
   * - 两者都无 → 本就没有挂起，返回 true；
   * - 抛异常 → 由调用方 catch 走 #248 的 500ms 重试 + server_log。
   */
  replayPendingInterrupt(sessionId: string): boolean {
    const agent = this.activeAgents.get(sessionId) || this.sessionAgentMap.get(sessionId);
    if (agent && typeof agent.getPendingInterrupt === 'function') {
      const pending = agent.getPendingInterrupt();
      if (pending) {
        this.emitInterruptToClient(sessionId, pending);
        return true;
      }
    }
    // 内存无可用 agent：查 DB 是否残留 pending 中断（进程重启 / agent 回收后的孤儿态）。
    const mgr = this.getSessionMgr();
    if (!mgr || typeof mgr.peekPendingInterrupt !== 'function') {
      // core dist 未重建（新符号缺失）时安全降级：视为无挂起，不误报失败。
      return true;
    }
    let orphan: { interruptId: string } | null = null;
    try {
      orphan = mgr.peekPendingInterrupt(sessionId);
    } catch (err) {
      logger.error("ws", `peekPendingInterrupt failed session=${sessionId}`, err);
      throw err; // 交给调用方重试
    }
    if (orphan) {
      // #269（三轮审查 P2）：用真正的 expireTaskInterrupt 写 status=expired（此前误用 resolve
      // 写成 resolved，审计无法区分「用户批准」与「后台重启失效」）。changes===1 才告警，
      // 顺带消除多实例/多 WS 并发下 peek 到同一条时的重复告警。
      let expired = false;
      try {
        if (typeof mgr.expireTaskInterrupt === 'function') {
          expired = mgr.expireTaskInterrupt(orphan.interruptId) === 1;
        } else if (typeof mgr.resolveTaskInterrupt === 'function') {
          // 旧 core dist 无 expireTaskInterrupt：降级为 resolved + [EXPIRED] 前缀，
          // 虽审计上不能按 status 区分，但至少能收敛 pending、不让 hasPending 永远为真。
          expired = mgr.resolveTaskInterrupt(orphan.interruptId, '[EXPIRED:AGENT_GONE]') === 1;
        }
      } catch (err) { logger.warn("agent", `孤儿中断收敛失败 ${orphan.interruptId}`, err); }
      if (expired) {
        logger.warn("agent", `[授权] 会话 ${sessionId} 孤儿挂起中断 ${orphan.interruptId} 已标记 expired（内存 agent 已回收）`);
        // 明确告知用户：这张卡点不动了，必须重新发起任务。
        this.emit("agentEvent", sessionId, {
          type: "server_log",
          level: "warn",
          message: "此前挂起的授权确认因后台服务重启已失效，本轮任务已中断。请重新发送消息以继续。",
        } as WSMessage);
      }
    }
    return true;
  }

  /**
   * §S1/L1：判断某会话后台 agent 是否仍有「挂起（未解决）的 HITL 中断」。
   * 用于 `/task-state` 快照，使前端在「run() 直接模式（无 plan）中断」场景下也能触发 resumeWS 恢复卡片。
   *
   * #258：内存无 agent 时也查 DB，避免进程重启后「有孤儿 pending 却报空闲」→ 前端不重建 WS、
   * 不告警。注意这里用 DB 只为保证「保守地认为可能有挂起」（触发 resumeWS 去走 replay 的诚实告警路径），
   * 并非承诺能从 DB 续跑 agent。
   */
  hasPendingInterrupt(sessionId: string): boolean {
    const agent = this.activeAgents.get(sessionId) || this.sessionAgentMap.get(sessionId);
    if (agent && typeof agent.getPendingInterrupt === 'function' && agent.getPendingInterrupt()) {
      return true;
    }
    const mgr = this.getSessionMgr();
    if (mgr && typeof mgr.peekPendingInterrupt === 'function') {
      // #271（三轮审查 P2）：DB 查询异常绝不能吞成 false——路由 /task-state 用 try/catch
      // 捕获本方法异常来置 queryFailed=true（#247）。若在此吞掉，快照会错误报告
      // 「确无挂起中断」，前端不再重建 WS，与「查询失败被当真」同构。让异常冒泡给路由。
      return !!mgr.peekPendingInterrupt(sessionId);
    }
    return false;
  }

  /**
   * §L7：判断某会话后台 agent 是否仍处于「主运行循环进行中（thinking/acting）」。
   * 用于 `/task-state` 快照，使前端在「run() 直接模式（无 plan、无挂起中断）的纯运行态」
   * 切回会话时也能触发 resumeWS 重建 WS 订阅、实时刷新 UI。
   */
  isRunning(sessionId: string): boolean {
    // #100：权威信号 = 本会话是否有「在途 run Promise」。它覆盖整个 guardedRun
    // （含「轮末 LLM 总结生成」阶段，此时 core 的 state.status 已不再是 thinking/acting，
    //  但 run 尚未结束、runPromises 仍持有它）。
    // 旧实现在此处二次以 agent.isRunning()（core 状态）为门 → 总结窗口内 /task-state 误报
    // isRunning=false → 前端失联看门狗（2×3s）误判「后台连接已中断，任务已结束（未收到完成信号）」
    // （用户反复遇到，尤其总结需 30~60s 时）。
    // 故：有在途 run 或挂起 HITL → 一律「运行中」；两者皆无 → 空闲
    //（僵尸 agent 状态不再误导前端——这本来是原注释要防的场景，靠 inFlight 判据即可覆盖）。
    if (this.runPromises.has(sessionId)) {
      const lastActivity = this.runLastActivityAt.get(sessionId) || 0;
      if (Date.now() - lastActivity <= RUN_ZOMBIE_IDLE_MS) return true;
      // 超过静默阈值仍悬置：视为僵尸运行态，不再对外报「运行中」（挂起的 HITL 中断仍如实上报）
      return this.hasPendingInterrupt(sessionId);
    }
    return this.hasPendingInterrupt(sessionId);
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
      // #253（扫描 P1-4）：向量库清理失败会让「已删除画像」在后续检索中复活。
      // 这里不阻断本地清空，但必须留下可观测日志，不能静默吞掉。
      rag.clearUserProfile().catch((err: unknown) => {
        logger.warn("memory", "清空用户画像后，RAG 向量库清理失败", err);
      });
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
      // #154 真修复：8192 兜底即空转元凶（38 工具定义占满预算）。缺省时与 core DEFAULT（32768）对齐；
      // 正常路径由前端按模型有效窗口×90% 求出（contextBudget）后随每条消息下发。
      maxContextTokens: maxContextTokens || 32768,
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
    const priority = config.queuePriority ?? 0;
    const inFlight = this.runPromises.get(sessionId);
    if (inFlight) {
      if (this.isSameMessage(this.currentMessage.get(sessionId), message)) {
        return inFlight; // 重连去重
      }
      // P1-3：cancelAgent 不再删除 runPromises，故「取消进行中」需等待旧 run 干净结束后再开新 run，
      // 杜绝同一 agent 实例被两个 generator 并发驱动。等待期间若另有新 run 已抢先在途，则按正常在途入队。
      if (this.cancellingSessions_.has(sessionId)) {
        await inFlight.catch(() => {});
        this.cancellingSessions_.delete(sessionId);
        if (this.runPromises.has(sessionId)) {
          // 极端并发：已有新 run 接管，按在途逻辑入队，避免同实例双驱
          const res = this.enqueueMessage(sessionId, message, config, priority);
          if (res.status === "rejected") {
            const cap = this.getQueueConfig(sessionId).maxQueue;
            this.emit("agentEvent", sessionId, {
              type: "error",
              message: `队列已满（reject 策略，上限 ${cap}），消息未入队，请等待当前任务结束或清空队列后重试`,
            } as WSMessage);
          }
          this.emitQueueState(sessionId);
          return Promise.resolve(); // P0-1：返回 resolved Promise，避免 .catch 作用于 undefined
        }
        // 否则落到下方开启新 run
      } else {
        // §3.1：在途 → 按会话队列策略入队（含 L1 去重 / 容量策略 / 拒绝）
        const res = this.enqueueMessage(sessionId, message, config, priority);
        if (res.status === "rejected") {
          const cap = this.getQueueConfig(sessionId).maxQueue;
          this.emit("agentEvent", sessionId, {
            type: "error",
            message: `队列已满（reject 策略，上限 ${cap}），消息未入队，请等待当前任务结束或清空队列后重试`,
          } as WSMessage);
        }
        // 不论入队/去重/拒绝，均广播最新队列状态供前端刷新「排队中 N 条」徽标
        this.emitQueueState(sessionId);
        return Promise.resolve(); // P0-1：返回 resolved Promise，避免 /send 的 .catch 作用于 undefined
      }
    }
    this.currentMessage.set(sessionId, message);
    const p = this.guardedRun(sessionId, message, config);
    this.runPromises.set(sessionId, p);
    this.runLastActivityAt.set(sessionId, Date.now());
    p.finally(() => {
      if (this.runPromises.get(sessionId) === p) this.runPromises.delete(sessionId);
      this.runLastActivityAt.delete(sessionId);
      this.currentMessage.delete(sessionId);
      // P1-3：旧 run 已真正结束，清除 cancelling 标志，避免标志长期滞留影响后续逻辑
      this.cancellingSessions_.delete(sessionId);
      // §3.1：当前任务结束，按策略出队「优先级最高、同优先级最早入队」的消息续跑
      const next = this.dequeueHighest(sessionId);
      if (next) {
        this.removeQueueKey(sessionId, next);
        this.emitQueueState(sessionId);
        void this.runAgent(sessionId, next.message, next.config);
      } else {
        this.messageQueue.delete(sessionId);
        this.queuedKeys.delete(sessionId);
        this.emitQueueState(sessionId);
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

  // ─────────────────────────────────────────────────────────────
  // §3.1 队列策略 / 优先级 / L1 去重（Phase A 落地）
  // ─────────────────────────────────────────────────────────────

  /** 读取（或回退默认）某会话的队列配置：默认 serial 策略、容量上限 10。 */
  private getQueueConfig(sessionId: string): SessionQueueConfig {
    return this.queueConfigs.get(sessionId) || { policy: "serial", maxQueue: 10 };
  }

  /** 设置某会话队列策略与可选容量上限（chat.ts POST /queue-policy 调用）。 */
  setQueuePolicy(sessionId: string, policy: QueuePolicy, maxQueue?: number): void {
    const cur = this.getQueueConfig(sessionId);
    this.queueConfigs.set(sessionId, { policy, maxQueue: maxQueue ?? cur.maxQueue });
    this.emitQueueState(sessionId);
  }

  /** 读取某会话队列状态快照（chat.ts GET /task-state、POST /queue-policy 调用）。 */
  getQueueState(sessionId: string): { depth: number; policy: QueuePolicy; maxQueue: number } {
    const cfg = this.getQueueConfig(sessionId);
    return { depth: this.messageQueue.get(sessionId)?.length || 0, policy: cfg.policy, maxQueue: cfg.maxQueue };
  }

  /** 清空某会话排队消息（chat.ts POST /clear-queue 调用）。 */
  clearQueue(sessionId: string): void {
    this.messageQueue.delete(sessionId);
    this.queuedKeys.delete(sessionId);
    this.emitQueueState(sessionId);
  }

  /** 广播队列状态事件（queue_state），前端据此渲染「排队中 N 条」徽标与策略。 */
  private emitQueueState(sessionId: string): void {
    const cfg = this.getQueueConfig(sessionId);
    const depth = this.messageQueue.get(sessionId)?.length || 0;
    this.emit("agentEvent", sessionId, {
      type: "queue_state",
      queueDepth: depth,
      queuePolicy: cfg.policy,
      message: depth > 0 ? `排队中 ${depth} 条（策略：${cfg.policy}）` : "",
    } as WSMessage);
  }

  /**
   * 入队一条消息，按会话策略处理（含 L1 去重 / 容量丢弃 / 拒绝），返回处理结果。
   * - serial：FIFO，RES-4 核心语义「绝不静默丢弃用户消息」，容量满也不淘汰（仅受内存约束）；
   * - drop_oldest：满则丢弃最早入队（与优先级无关）；
   * - priority：满则丢弃优先级最低（同优先级取最早）；
   * - reject：满则拒绝新消息（返回 rejected，由调用方通知用户）。
   */
  private enqueueMessage(
    sessionId: string,
    message: string | { type: string; text?: string; image_url?: { url: string } }[],
    config: RunAgentConfig,
    priority: number,
  ): { status: "enqueued" | "duplicate" | "rejected" } {
    const key = JSON.stringify(message);
    const cfg = this.getQueueConfig(sessionId);
    const q = this.messageQueue.get(sessionId) || [];
    // L1 去重：排队中已存在相同消息指纹 → 不重复入队（避免取消/重连导致的重复触发）
    const keys = this.queuedKeys.get(sessionId) || new Set<string>();
    if (keys.has(key)) return { status: "duplicate" };

    const item: QueueItem = { message, config, priority, enqueuedAt: Date.now() };

    if (cfg.policy === "reject") {
      if (q.length >= cfg.maxQueue) return { status: "rejected" };
      q.push(item);
    } else if (cfg.policy === "drop_oldest") {
      q.push(item);
      if (q.length > cfg.maxQueue) {
        const dropped = q.shift()!; // 丢弃最早入队（与优先级无关）
        this.removeQueueKey(sessionId, dropped);
      }
    } else if (cfg.policy === "priority") {
      q.push(item);
      if (q.length > cfg.maxQueue) {
        const idx = this.lowestPriorityIndex(q);
        const dropped = q.splice(idx, 1)[0]; // 丢弃优先级最低（同优先级取最早）
        this.removeQueueKey(sessionId, dropped);
      }
    } else {
      // serial（默认 FIFO）：绝不静默丢弃用户消息
      q.push(item);
    }

    keys.add(key);
    this.queuedKeys.set(sessionId, keys);
    this.messageQueue.set(sessionId, q);
    return { status: "enqueued" };
  }

  /** 取出「优先级最高、同优先级最早入队」的消息并移出队列（当前任务结束后续跑用）。 */
  private dequeueHighest(sessionId: string): QueueItem | undefined {
    const q = this.messageQueue.get(sessionId);
    if (!q || q.length === 0) return undefined;
    let bestIdx = 0;
    for (let i = 1; i < q.length; i++) {
      const b = q[bestIdx];
      const c = q[i];
      if (c.priority > b.priority || (c.priority === b.priority && c.enqueuedAt < b.enqueuedAt)) {
        bestIdx = i;
      }
    }
    const [item] = q.splice(bestIdx, 1);
    this.messageQueue.set(sessionId, q);
    return item;
  }

  /** 在排队指纹集合里剔除某条消息（出队 / 容量淘汰时调用）。 */
  private removeQueueKey(sessionId: string, item: QueueItem): void {
    const keys = this.queuedKeys.get(sessionId);
    if (!keys) return;
    keys.delete(JSON.stringify(item.message));
    if (keys.size === 0) this.queuedKeys.delete(sessionId);
    else this.queuedKeys.set(sessionId, keys);
  }

  /** 取队列中「优先级最低（同优先级最早入队）」的下标，供 priority 策略溢出淘汰使用。 */
  private lowestPriorityIndex(q: QueueItem[]): number {
    let idx = 0;
    for (let i = 1; i < q.length; i++) {
      const b = q[idx];
      const c = q[i];
      if (c.priority < b.priority || (c.priority === b.priority && c.enqueuedAt > b.enqueuedAt)) {
        idx = i;
      }
    }
    return idx;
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
        const text = typeof m.content === 'string' ? m.content : '';
        // #41：丢弃「空助手消息」。历史里存在大量 content 为空的 assistant 占位记录
        // （工具调用被中断 / 轮次异常结束），把它们喂给模型会形成 "assistant: '' 后接
        // 用户旧提问" 的畸形序列，诱导模型顺着旧话题续写（本轮问"当前目录有什么"却答历史项目）。
        if (m.role === 'assistant' && !text.trim() && !(m.tool_calls && m.tool_calls.length)) {
          continue;
        }
        const msg: any = {
          role: m.role,
          content: text,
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
      // #41：历史条数上限（防止陈旧内容淹没 + trimMessages 连锁错乱）。
      // #116 修复：「取末尾 N 条 → 跳过开头 tool」的旧截断在**长工具回合**下会整窗全 tool——
      // 实测（2026-10-11 ashjvf 会话 188 条、末轮 30+ 次工具调用）：末 24 条全为 tool 结果，
      // skip-leading 后 finalHistory=0 → loadHistory 未调用 → 会话记忆完全丢失
      //（Agent 自述「没有之前的对话记忆」+ 检索召回 0）。
      // 改为「锚定最近一条 user 消息」的窗口：从候选起点向前回退到 tool 之前的父 assistant、
      // 再吞到最近的 user（含），保证窗口以用户提问为锚、tool 消息永不孤儿；总长上限 88 条。
      const MAX_HISTORY = 24;
      let start = Math.max(0, history.length - MAX_HISTORY);
      // 起点若为 tool → 向前跳到非 tool（其父 assistant / 更早的 user），避免孤儿 tool 消息
      while (start > 0 && history[start].role === 'tool') {
        start--;
      }
      // 再回退到最近的 user 消息（含）作为窗口锚点——保证窗口以「用户提问」开头；回退上限 64 条
      let anchor = start;
      while (anchor > 0 && history[anchor].role !== 'user' && start - anchor < 64) {
        anchor--;
      }
      // 上限截断若又落在 tool 上，继续向前补父 assistant（最多再回 12 条）
      while (anchor > 0 && history[anchor].role === 'tool') {
        anchor--;
      }
      const finalHistory = history.slice(anchor);
      if (finalHistory.length > 0) {
        loop.loadHistory(finalHistory);
      }
    } catch (err) {
      logger.error("agent", `加载会话 ${sid} 历史消息失败`, err);
    }
  }

  private async guardedRun(
    sessionId: string,
    message: string | { type: string; text?: string; image_url?: { url: string } }[],
    config: RunAgentConfig
  ): Promise<void> {
    logger.info("agent", `会话 ${sessionId} 启动 Agent 运行 (provider=${config?.providerId})`);
    await loadCore();
    // #56 修复：确保 RAG/Embedding 已初始化。此前 initialize() 仅由语义搜索
    // (semanticSearchMessages) 触发，正常对话链路从不调用 → ragService 恒 null
    // → getOrCreateContextComposer 恒返回 null → AgentLoop 无 contextComposer，
    // 既不装配上下文也不发 context_info，前端上下文条恒 0。幂等且失败安全
    // （initialize 内部 catch 降级，不阻断主流程）。
    // 注：真实工作区在下方 projectPath/workspacePath 计算后再传入（#4 修复 RAG 错目录）。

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
    // #4 修复：用真实 projectPath 初始化 RAG/Embedding（此前 initialize() 无参调用 → workspacePath 恒 /workspace → 索引/检索落错目录）
    await this.initialize(workspacePath);
    // P1-4：强制本会话使用「其工作区」的 ragService（按工作区分桶），避免并发多工作区串味；
    // 并把全局 MainAgent 的 ragService 指向本工作区实例（用户画像索引等依赖它）。
    this.ragService = this.ragServices_.get(workspacePath) ?? null;
    try {
      const { mainAgent } = await import("@moforge/core");
      mainAgent.setRagService(this.ragService);
    } catch { /* best-effort */ }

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
      logger.warn("agent", `会话 ${sessionId} 缺少 API Key，已中断运行`);
      return;
    }

    // 缓存键必须含 workspacePath（§2.4 验收项）：否则切换任务子目录仍复用旧实例、文件落错目录
    const configKey = `${makeConfigKey(config)}|${workspacePath}`;
    // #192：agent 粒度改为「一会话一实例」。注册表的 key 用 sessionId，
    // 同目录多会话不再共享实例 —— 共享实例在并发时会被 setSessionId 互相清空上下文（串会话）。
    // projectPath 仍记录在工作区映射里，用于文件树/RAG 分桶与「项目画像」。
    this.sessionProjectMap.set(sessionId, projectPath);

    const cachedKey = this.sessionConfigKeys.get(sessionId);
    let agent: any = this.agentRegistry.get(sessionId);

    if (agent && cachedKey !== configKey) {
      // 配置变更（切换模型/执行模式）→ 重建本会话实例，并清理旧上下文编排器
      agent = null;
      this.agentRegistry.release(sessionId);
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
      agent = this.agentRegistry.acquire(sessionId, {
        // cacheKey 含 workspacePath：同会话切换工作目录时重建实例，避免文件落错目录
        cacheKey: configKey,
        factory: () => {
          const loop = new AgentLoop({
            provider,
            toolRegistry: registry,
            model: config.model,
            // 思考强度：前端随运行参数带来的档位（模型声明了 reasoningEfforts 才有值）
            reasoningEffort: (config as { reasoningEffort?: string }).reasoningEffort,
            // #187：0 = 不限制轮次，必须用 `??` 保留（`||` 会把 0 吞成 30）
            maxTurns: config.maxTurns ?? 30,
            toolTimeout: (config.toolTimeout || 120) * 1000,
            // #163：HITL 中断超时策略注入（typeof 判定保留 0=永不超时这一合法值）
            interruptTimeoutMs:
              typeof config.interruptTimeoutMs === "number" ? config.interruptTimeoutMs : undefined,
            interruptTimeoutAction: config.interruptTimeoutAction,
            maxContextTokens: config.maxContextTokens,
            summaryMaxTokens: config.summaryMaxTokens,
            // #1210：请求体轨迹预览上限（构造期固化，改后经 cacheKey 重建）
            traceBodyPreviewMaxChars: config.traceBodyPreviewMaxChars,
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
      logger.error("agent", "同步权限策略失败", err);
    }

    // F1: 记录本会话精确 agent 实例，供 isRunning/hasPendingInterrupt/replayPendingInterrupt 精确命中
    this.sessionAgentMap.set(sessionId, agent);
    this.activeAgents.set(sessionId, agent);

    // #192：实例已按会话隔离，不再需要 setSessionId + 重载历史的「切身份」补丁。
    // 新实例在 factory 里以当前 sessionId 构造并注入本会话历史；跨会话并发时也互不影响。

    // 【#154 真修复·配置热更新】maxTurns / maxContextTokens 不参与 makeConfigKey（改它们不应重建 agent、
    // 丢掉已建立的对话上下文），但目录级常驻 agent 此前会永远沿用创建时的旧值——用户把「最大对话轮次」
    // 改成 3000 完全不生效就是这里。改为每次运行前热同步到实例（core 提供 setMaxTurns/setMaxContextTokens）。
    try {
      // #187：`??` 而非 `||`——0 = 不限制轮次是合法配置
      agent.setMaxTurns?.(config.maxTurns ?? 30);
      agent.setMaxContextTokens?.(config.maxContextTokens || 32768);
      agent.setSummaryMaxTokens?.(config.summaryMaxTokens ?? 8192);
      // #163：中断超时策略同样热更新（不参与 makeConfigKey，改设置不该重建 agent）
      agent.setInterruptTimeout?.(
        typeof config.interruptTimeoutMs === "number" ? config.interruptTimeoutMs : 600000,
        config.interruptTimeoutAction || "decline",
      );
    } catch (err) {
      logger.error("agent", "热更新 agent 运行配置（maxTurns/maxContextTokens）失败", err);
    }

    // F3（完成预留字段）：为「目录级 agent」分配稳定 agentId（按目录派生，跨任务/重启一致），
    // 仅当会话尚未绑定时持久化到 SessionMeta.agent_id/agent_type（§3.1 目录 agent 身份）。
    if (mgr && !meta?.agentId) {
      const stableAgentId = `agent-${normalizeProjectPath(projectPath) || projectPath}`;
      try {
        mgr.updateAgentBinding(sessionId, stableAgentId, 'default');
      } catch (err) {
        logger.error("agent", `绑定目录 agent ${stableAgentId} 失败`, err);
      }
    }

    const cacheKey = providerCacheKey(config);
    const provider = this.providerCache.get(cacheKey);

    const messageText = typeof message === 'string' ? message : message.find((b: any) => b.type === 'text')?.text || '';
    const userMsgId = crypto.randomUUID();
    this.addMessage(sessionId, {
      id: userMsgId,
      role: "user",
      content: messageText,
      timestamp: Date.now(),
    });
    // #60:关键操作日志——收到用户消息
    logger.info("agent", `[消息] 会话 ${sessionId} 收到用户消息（${messageText.length} 字）`);
    // §多模态持久化：把前端上传后回传的附件 id 回链到刚落库的用户消息
    const pendingAtts = (config as any).attachments as AttachmentMeta[] | undefined;
    if (pendingAtts && pendingAtts.length) {
      try {
        const mgr = this.getSessionMgr();
        mgr?.linkAttachmentsToMessage?.(sessionId, userMsgId, pendingAtts.map((a) => a.id));
      } catch (err) {
        logger.error("agent", `回链附件失败 sessionId=${sessionId}`, err);
      }
    }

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
        // #60:关键操作日志——意图判定结果（LLM 唯一权威 + 执行模式覆盖后）
        logger.info(
          "agent",
          `[意图] 会话 ${sessionId} needsPlan=${needsPlan}（execMode=${config.execution?.mode || "auto"}，operations=${ops.length}）`,
        );

        if (needsPlan) {
          // 问题1/§4.1：第二次 LLM 调用（拆解步骤）前下发进度占位
          this.emit("agentEvent", sessionId, { type: "progress", phase: "plan", message: "⏳ 正在规划执行步骤…" } as WSMessage);
          const planner = new TaskPlanner(provider);
          try {
            // #167：规划期间把已闭合的顶层步骤实时推给前端（plan_preview），
            // 任务面板因此能在模型生成几十步的几分钟里逐步长出清单，而非空面板。
            rawPlan = await planner.plan(intent, (steps: { index: number; description: string; expectedOutcome?: string }[]) => {
              this.emit("agentEvent", sessionId, {
                type: "plan_preview",
                planPreview: steps,
              } as WSMessage);
            });
          } catch (planErr) {
            // #30-2：规划失败**不再静默吞掉**。否则用户看到「复杂任务一步结束、任务拆分面板空白」却无从解释。
            // 记录错误并透出一条 warn 到对话区（LogPanel 可见），随后照常退回直接执行（不阻断本轮）。
            logger.error("agent", "任务规划失败（LLM 未返回可用计划），本轮退回直接执行", planErr);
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
                // #138c：planner 提示词已要求输出 expectedOutcome（预期产出），与 description 语义区分
                expectedOutcome: s.expectedOutcome || s.description,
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
                // 功能 D：规划器标记的可委派步骤 → executePlan 走子代理分支
                delegateable: s.delegateable === true,
                subagentAsync: s.subagentAsync !== false,
              })),
            };
            useExecutePlan = true;

            // #205：本轮消息与计划的关联回填。
            // plan 由 TaskPlanner 在 user / assistant 两条消息落库之后才生成（见 :1667 / :1694），
            // 因此无法在 addMessage 时传 planId；此处在 rawPlan.id 确定后单列 UPDATE 回填，
            // 只改 plan_id 一列，避开 F6（见 saveSession 注释）指出的 addMessage / updateMessage
            // 并发全量重存会覆盖流式 content 的竞态。直连模式不进入此分支，plan_id 保持 NULL。
            try {
              const mgr = this.getSessionMgr();
              if (mgr && typeof mgr.linkMessagesToPlan === "function") {
                const linked = mgr.linkMessagesToPlan(
                  sessionId,
                  [userMsgId, assistantMsg.id],
                  rawPlan.id,
                );
                logger.info("agent", `[消息] 会话 ${sessionId} 本轮 ${linked} 条消息已关联计划 planId=${rawPlan.id}`);
              } else {
                logger.warn("agent", "linkMessagesToPlan 不可用（core dist 未重建？），本轮消息未关联计划");
              }
            } catch (e) {
              logger.error("agent", "关联本轮消息与计划失败", e);
            }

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
                  safety: normalizePlanSafety(s.safety?.level),
                  complexity: (s.complexity && s.complexity <= 3 ? 'simple' : s.complexity <= 7 ? 'moderate' : 'complex'),
                  dependencies: (s.dependencies || []).map((d: number) => `step-${d}`),
                  parentStepId: s.parentStepId ?? undefined, // P1-2 嵌套
                  depth: s.depth ?? 0,
                  path: s.path ?? '',
                })));
              }
            } catch (e) {
              logger.error("agent", "保存计划到数据库失败", e);
            }
          } else {
            // #35：LLM 判为需要拆解、但规划器未产出任何步骤（空列表）→ 不建 plan，
            // 前端「任务拆分」面板也不会出现。此处显式留痕，避免「面板空白」无迹可查。
            logger.warn("agent", "规划器返回空步骤列表，本轮不建计划（退回直接执行）");
            this.emit("agentEvent", sessionId, {
              type: "server_log",
              level: "warn",
              message:
                "规划未产出步骤（模型返回空列表），本轮改为直接执行；若确需拆解，请补充更明确的目标或改用「先计划」模式。",
            } as WSMessage);
          }
        }
        // #167：规划未产出可用计划（抛错，或返回空步骤）时清空预览 ——
        // 否则右栏会一直停在「任务拆解中 · 已生成 N 步…」，而本轮实际已退回直接执行。
        if (!plan) {
          this.emit("agentEvent", sessionId, { type: "plan_preview", planPreview: [] } as WSMessage);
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
          logger.error("agent", "saveUserProfileEntry (planner_thinking, structured) failed", err);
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
        // #1209-8：判定完成即立刻告知前端「本轮无需拆解」，不要等 done 才翻状态。
        // 用户在长 LLM 调用期间看到的一直是「正在拆解任务」，与真实阶段不符。
        // #1210 审查 P1：此处提前发的 task_simple 与 done 前的同名事件双发，
        // 前端每次都 finalizeStream(done) 会提前关闭流式，后续 LLM/工具段写进已完成流并被终态锁拒绝。
        // 统一只在 done 前发一次（见下方 isSimpleTask && !cancelled 分支）。
      } catch (planningErr) {
        // #30-2：规划块内任何未预期异常都留痕（原先 `catch { /* optional */ }` 静默吞），
        // 避免「复杂任务未被拆解 / 简单任务无徽标」这类退化无迹可查。此处不阻断本轮，照常退回直接执行。
        logger.error("agent", "意图/规划流程异常，本轮退回直接执行", planningErr);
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
    // #55：core.run() 会 yield done；executePlan() 正常完成在 task_done 后直接结束（不发 done）。
    // 记录 core 是否已发过 done，finally 里据此补发，保证前端每轮必收到一次 done 作为统一收尾信号
    // （且必在轮末总结发出之后），前端才置 isRunning=false 并排空队列。
    let coreDoneSeen = false;
    const emitRoundSummaryOnce = async (): Promise<void> => {
      if (roundSummarySent) return;
      roundSummarySent = true;
      try {
        // #55 时序修复：超时保护只应包住「LLM 调用本身」(见 emitRoundSummary 内部)，
        // 这里**绝不**再套 8s Promise.race——否则 Promise.race 抢先 resolve 后本函数即返回，
        // 调用方随即发出 done，而 round_summary 完成体还在后头 → 前端在总结未就位时就把队列排空
        // （用户反馈「总结没结束队列里的消息就发出去了」）。emitRoundSummary 自身已保证「必发
        // round_summary 完成体（超时兜底）」，故此处直接 await 即可，done 必然在 summary 之后到达。
        await this.emitRoundSummary(sessionId, agent, assistantMsg.id, roundOutcome);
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
              seq: ++this.eventSeq,
              hint: mapContextHint(meta),
            } as WSMessage);
            {
              // P2-7 上下文用量：把 token 拆解透传给前端用量面板；
              // #上下文持久化：同时把最近一次快照落库（best-effort），供 /task-state 在打开会话时回放，
              // 修复「切回已完成会话上下文显示 0 / 窗口上限」。
              const usageSnapshot = mapContextUsage(meta);
              this.emit("agentEvent", sessionId, {
                type: "context_usage",
                usage: usageSnapshot,
              } as WSMessage);
              try {
                this.getSessionMgr()?.saveContextUsage?.(sessionId, usageSnapshot);
              } catch { /* 落库失败不影响推送 */ }
            }
            continue;
          }
          if ((event as any).type === "done") {
            coreDoneSeen = true;
            if ((event as any).cancelled) roundOutcome = "cancelled";
            // #8 对称修复：计划模式同样在 done 之前发出轮末总结，避免 finally 兜底晚于 done 被前端关 WS 丢弃（总结卡永驻「生成中」）
            await emitRoundSummaryOnce();
          }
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
              seq: ++this.eventSeq,
              hint: mapContextHint(meta),
            } as WSMessage);
            {
              // P2-7 上下文用量：把 token 拆解透传给前端用量面板；
              // #上下文持久化：同时把最近一次快照落库（best-effort），供 /task-state 在打开会话时回放，
              // 修复「切回已完成会话上下文显示 0 / 窗口上限」。
              const usageSnapshot = mapContextUsage(meta);
              this.emit("agentEvent", sessionId, {
                type: "context_usage",
                usage: usageSnapshot,
              } as WSMessage);
              try {
                this.getSessionMgr()?.saveContextUsage?.(sessionId, usageSnapshot);
              } catch { /* 落库失败不影响推送 */ }
            }
            continue;
          }
          if ((event as any).type === "done") {
            coreDoneSeen = true;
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
      logger.error("agent", "本轮执行异常，仍将生成结果报告", runErr);
      await emitRoundSummaryOnce();
      throw runErr;
    } finally {
      // 运行收尾日志：无论正常/异常/取消，统一在此记录，便于排查「后台出错」现场
      logger.info("agent", `会话 ${sessionId} 运行结束（终态=${roundOutcome}）`);
      // 计划路径兜底：经典路径已在 done 前发出（见上），once 守卫保证不重复、不晚发丢包。
      try {
        await emitRoundSummaryOnce();
      } catch {
        /* 非致命 */
      }
      // #55：executePlan 正常完成时 core 在 task_done 后直接结束、不发 done → 前端此前只能靠
      // task_done 提前收尾（isRunning=false + 关 WS），导致轮末总结（最长 8s）生成期间队列被排空、
      // round_summary 完成体发到已关闭的旧连接上丢失（总结卡骨架永驻「生成中」）。
      // 统一在总结发出之后补发 done 作为每轮收尾信号（core 已发过则不重复）：
      // 前端收到 done 才置 isRunning=false 并排空队列——那时总结已就位、WS 仍开着（完成体必达）。
      if (!coreDoneSeen) {
        this.emit("agentEvent", sessionId, {
          type: "done",
          cancelled: roundOutcome === "cancelled",
        } as WSMessage);
      }
      // #254：终态强制全量回写（含 tool_calls）；过程中的增量落库由 text 事件节流触发。
      this.persistAssistantContentThrottled(sessionId, assistantMsg, true);
      this.lastAssistantContentPersist.delete(sessionId);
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
    // #144：先确保 core 符号已懒加载——此前「能力」页在未选对话时查询，loadCore 尚未执行、
    // ToolRegistry 仍为 null，new ToolRegistry() 抛错被 catch 吞掉返回空数组（「暂无工具信息」）。
    // 工具能力是 Agent 固有属性（12 族静态注册），不应依赖会话初始化时序；loadCore 幂等。
    await loadCore();
    const registry = new ToolRegistry();
    // 注册基础工具
    const { createFileTools, createSearchTools, createGitTools, createWebTools } = await import("@moforge/core");
    const { createProcessTools, createProjectTools } = await import("@moforge/core");
    const { createGitExtendedTools } = await import("@moforge/core");
    const { createTaskTools } = await import("@moforge/core");
    const { createEnvCheckTool, previewTool } = await import("@moforge/core");
    const { createCodeGenTools } = await import("@moforge/core");
    const { createBrowserTools, createImageTools } = await import("@moforge/core");
    // #33 用户交互：ask_user（Agent 执行中主动向用户提问，choice/input 中断）
    const { createAskUserTools } = await import("@moforge/core");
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
    const { createPreferenceTool } = await import("@moforge/core");
    const sm = this.getSessionMgr();
    if (sm) {
      registry.register(createPreferenceTool(sm));
    }
    // #157：历史对话检索工具（远期历史按需检索，闭包持有 SessionManager）
    if (sm) {
      const { createHistoryTool } = await import("@moforge/core");
      registry.registerAll(createHistoryTool(sm));
    }
    return registry;
  }

  /**
   * #34 工具能力清单（供前端「Agent 能做什么」面板展示）。
   *
   * @returns 各工具的名称 / 描述 / 风险等级 / 是否需授权
   */
  async getToolCatalog(): Promise<
    Array<{ name: string; description: string; riskLevel: string; requiresApproval: boolean; parameters?: unknown }>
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
            // #1211：下发工具参数 JSON Schema，供设置页「能力详情」点击展示完整定义
            parameters: tool?.definition?.function?.parameters ?? null,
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
    // #70（B+A 条件式总结）：纯问答轮（0 工具）core 不调 LLM 归纳，summarizeRound 会**近似同步**
    // 返回直答结果报告；此时若仍先发 pending 骨架，前端会闪一下「正在生成本轮总结…」再被立刻覆盖
    // （观感突兀）。故先用 core 同一判据探一次：需要 LLM 才发骨架，不需要就直接发实体。
    // typeof 守卫：core dist 未重建时该方法缺失 → 退回旧行为（总是发骨架），不会抛错。
    const needsLlm =
      typeof agent.needsLlmSummary === "function" ? agent.needsLlmSummary() : true;
    // #75：纯问答轮（0 工具）core 的 buildDirectAnswerSummary 已返回 null（不产卡），
    // 但此处若仍 emit round_summary，前端会收到一个空实体 → 照样冒出一张空卡（缺口 A）。
    // 故纯问答轮**彻底不发** round_summary（pending 与实体都不发），答案即 agent 正文。
    // typeof 守卫：core dist 未重建时 needsLlmSummary 缺失 → needsLlm=true 退回旧行为，安全。
    if (!needsLlm) return;
    // #41-问题1：summary 是一次 LLM 调用、产出为 JSON 对象，无法增量渲染；若只在生成完才发，
    // 前端会从「执行流结束」直接跳到「总结卡」，观感上就是「凭空蹦出来」。
    // 故先发一个 pending 骨架事件占位，让前端即时渲染「正在生成本轮总结…」，生成完再用实体覆盖。
    if (needsLlm) {
      this.emit("agentEvent", sessionId, {
        type: "round_summary",
        messageId: assistantId,
        round,
        pending: true,
      } as WSMessage);
    }
    // #31：把终态透传给 core，让总结如实措辞（取消/中断不谎报"已完成"）
    // #55 时序修复（关键）：超时保护**只包住 LLM 调用**，绝不包住「发送 summary 事件」。
    // 旧实现把整个 emitRoundSummary 放进 Promise.race(8000)，一旦总结生成超过 8s，定时器抢先
    // resolve，使 done 在 round_summary 完成体之前到达；前端据此置 isRunning=false 排空队列，
    // 表现为「上一轮还在生成中、下一轮已开始」（用户截图反馈）。
    // 现改为：LLM 调用超时仅返回 null，仍由下方统一发出 round_summary 完成体（兜底内容），
    // 保证 done 永远在 round_summary 之后到达；前端 composeFinalSummary 会以 agent 实际正文
    // 覆盖 overview，故兜底留空 overview 也安全。
    // #99（用户设计）：轮末 LLM 总结「宁可等久、绝不因慢而丢弃」。
    // 不再用 14s 短时限把「慢」当失败——summarizeRound 内部已 await 完整流式响应，
    // 只有在「真正的网络/API/解析异常」时才会回落 buildLocalRoundSummary（其内部 catch）。
    // 仅保留一个很宽的天花板（视为连接挂死→按异常兜底），正常慢请求会完整返回真实归纳。
    // 须 < 前端 TASK_DONE_FALLBACK_MS(120000)，确保服务端 done 始终先于前端兜底定时器到达（保持 #55 时序）。
    const SUMMARY_MAX_WAIT_MS = 90000;
    logger.info("agent", `[轮末总结] 开始为 round ${round} 生成结果报告（过程轮，调 LLM 归纳）`);
    let summary: any = null;
    try {
      summary = await Promise.race([
        agent.summarizeRound(round, outcome, (delta: string) => {
          // #105：流式打字机——把 LLM 边生成边抽出的 overview 增量片段实时下发给前端
          if (delta) {
            this.emit("agentEvent", sessionId, {
              type: "round_summary_delta",
              messageId: assistantId,
              delta,
            } as WSMessage);
          }
        }),
        new Promise((resolve) => setTimeout(() => resolve(null), SUMMARY_MAX_WAIT_MS)),
      ]);
    } catch (err) {
      logger.error("agent", `[轮末总结] round ${round} summarizeRound 抛异常，转本地兜底`, err);
      summary = null;
    }
    if (!summary) {
      logger.warn("agent", `[轮末总结] round ${round} 未产出真实归纳（超时或 LLM 异常），已用本地兜底卡`);
    } else {
      logger.info("agent", `[轮末总结] round ${round} 真实归纳已生成（overview 长度 ${String((summary.overview || "").length)}）`);
    }
    // #94：LLM 超时/异常导致 summarizeRound 返回 null 时，用 core 真实 roundToolStats 重建统计，
    // 避免落库空卡（stats.total=0）使「本轮执行」卡片恒显 0 次（用户反馈）。
    // computeRoundStats / buildLocalRoundSummary 是 core 私有方法，经 (agent as any) 在运行时访问；
    // 二者均随现有 dist 发布，无需重建 core。typeof 守卫保证安全降级。
    let finalSummary: any = summary;
    if (!finalSummary && typeof (agent as any).buildLocalRoundSummary === "function") {
      const uq = (agent as any).currentUserQuestion || (agent as any).lastUserMessage || "";
      finalSummary = (agent as any).buildLocalRoundSummary(uq, outcome);
    }
    if (!finalSummary && typeof (agent as any).computeRoundStats === "function") {
      finalSummary = { overview: "", stats: (agent as any).computeRoundStats(), sections: [], outcome };
    }
    if (!finalSummary) {
      finalSummary = { overview: "", stats: { total: 0, done: 0, failed: 0, skipped: 0 }, sections: [], outcome };
    }
    // #244（扫描 P0-1）：服务端权威落库——总结由服务端 LLM 产出，此前却只发 WS、由前端
    // 收到后再 POST 回写，前端卡住/刷新/断连错过终态即永久丢失（与 #243 执行流同构）。
    // 这里在产出 finalSummary 的同一处直接落库，服务端不再依赖前端存活；前端若仍 POST
    // composed 版本（合并了正文），INSERT OR REPLACE 会覆盖为更完整的版本，二者幂等兼容。
    const roundSummaryMgr = this.getSessionMgr();
    if (roundSummaryMgr && typeof (roundSummaryMgr as any).saveRoundSummary === "function") {
      try {
        // #264（二次审查 P2-2）：saveRoundSummary 内部吞错返回 false（从不 throw），
        // 旧代码丢弃返回值 → catch 是死代码、DB 写失败静默。这里显式判 false 记告警，
        // 让「服务端权威落库失败」可见；前端 POST 仍兜底（INSERT OR REPLACE 幂等）。
        const saved = (roundSummaryMgr as any).saveRoundSummary(sessionId, assistantId, finalSummary);
        if (saved === false) {
          logger.warn("agent", `[轮末总结] round ${round} 服务端落库返回失败（session=${sessionId} message=${assistantId}），依赖前端 POST 兜底`);
        }
      } catch (err) {
        // 落库失败不阻断 WS 下发；由前端 POST 兜底
        logger.warn("agent", `[轮末总结] round ${round} 服务端落库异常，保留前端 POST 兜底`, err);
      }
    }
    this.emit("agentEvent", sessionId, {
      type: "round_summary",
      messageId: assistantId,
      round,
      summary: finalSummary,
    } as WSMessage);
  }

  private async processAgentEvent(sessionId: string, event: any, assistantMsg: StoredMessage): Promise<void> {
    // #115-6：每个事件即一次活动打点（含心跳/工具/文本/trace 等）——僵尸判定依据
    this.runLastActivityAt.set(sessionId, Date.now());
    // #60:关键操作日志——core 上报的运行错误（warn 级；事件本身仍走后续通用转发）
    if (event.type === "error") {
      logger.warn("agent", `[错误] 会话 ${sessionId}：${event.message || event.content || "未知错误"}`);
    }
    const wsMsg: WSMessage = {
      seq: ++this.eventSeq,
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
    if (event.type === "ask_resolved") {
      logger.info("agent", `[授权] 会话 ${sessionId} 中断已恢复 interruptId=${event.interruptId}`);
      this.emit("agentEvent", sessionId, {
        type: "ask_resolved",
        interruptId: event.interruptId,
        items: event.items,
      } as WSMessage);
      return;
    }
    // #57 超时/断线自动拒绝广播：透传给前端关闭中断卡，避免卡片永驻、点击无效
    if (event.type === "interrupt_closed") {
      logger.info("agent", `[授权] 会话 ${sessionId} 中断自动关闭（超时/拒绝）interruptId=${event.interruptId}`);
      // #163 附带修复：超时/断线自动关闭时也要把 task_interrupts 落终态。
      // 旧实现只在用户真实响应时 resolveTaskInterrupt，超时路径不落库 → 该条永远停在 pending，
      // 中断记录与计划实际状态长期不一致（回放/排障会被误导）。
      try {
        const mgr = this.getSessionMgr();
        if (mgr && typeof mgr.resolveTaskInterrupt === "function") {
          mgr.resolveTaskInterrupt(event.interruptId, `自动关闭: ${event.message || "等待响应超时"}`);
        }
      } catch (err) {
        logger.warn("agent", `中断落终态失败 interruptId=${event.interruptId}`, err);
      }
      this.emit("agentEvent", sessionId, {
        type: "interrupt_closed",
        interruptId: event.interruptId,
        message: event.message,
        auto: event.auto,
      } as WSMessage);
      return;
    }
    if (event.type === "trace") {
      try {
        const mgr = this.getSessionMgr();
        if (mgr && typeof mgr.appendTrace === "function" && event.entry) {
          mgr.appendTrace(event.entry);
        }
      } catch {
        /* persistence best-effort */
      }
      this.emit("agentEvent", sessionId, { type: "trace", seq: ++this.eventSeq, entry: event.entry } as WSMessage);
      return;
    }

    // 功能 D：子代理状态透传（主代理委派子任务后下发给前端的进度卡片，不阻断主对话流）。
    // 必须在末尾通用 wsMsg 之前显式处理：通用 wsMsg 不携带 taskId/label/status/result，会丢字段导致前端卡片无法渲染。
    if (event.type === "subagent_status") {
      this.emit("agentEvent", sessionId, {
        type: "subagent_status",
        taskId: event.taskId,
        status: event.status,
        label: event.label,
        stepId: event.stepId,
        planId: event.planId,
        result: event.result,
      } as WSMessage);
      return;
    }

    if (event.type === "text") {
      assistantMsg.content += event.content || "";
      this.persistAssistantContentThrottled(sessionId, assistantMsg);
    } else if (event.type === "tool_end") {
      if (!assistantMsg.toolResults) assistantMsg.toolResults = [];
      // #42-4：同步累积 tool_calls。此前只记 toolResults，导致落库后 assistant 消息
      // 的 tool_calls 恒为空，而 tool_results 有值 → 重开会话还原出的 tool 消息成为孤儿
      // （OpenAI 协议要求 tool 消息必须紧跟其 parent 的 assistant.tool_calls）。
      // 这里按 tool_end 事件携带的 toolCallId/toolName 重建最小可用的 toolCalls 条目。
      if (!assistantMsg.toolCalls) assistantMsg.toolCalls = [];
      if (event.toolCallId && !assistantMsg.toolCalls.some((t) => t.id === event.toolCallId)) {
        assistantMsg.toolCalls.push({
          id: event.toolCallId,
          function: {
            name: event.toolName || "",
            arguments: JSON.stringify(event.params || {}),
          },
        });
      }
      const currentStep = this.sessionCurrentStep.get(sessionId);
      const result = event.result;
      const success = result?.success !== false;
      const output = typeof result?.output === "string"
        ? result.output
        : typeof result === "string"
          ? result
          : JSON.stringify(result);
      // #60:关键操作日志——工具执行结果（名称+成败；失败附错误摘要）
      logger.info(
        "agent",
        success
          ? `[工具] 会话 ${sessionId} ${event.toolName || "?"} 执行成功`
          : `[工具] 会话 ${sessionId} ${event.toolName || "?"} 执行失败：${String(output).slice(0, 120)}`,
      );
      const errorText = typeof result?.error === "string" ? result.error : undefined;
      assistantMsg.toolResults.push({
        toolCallId: event.toolCallId,
        name: event.toolName || "",
        // #17 修复：此前成功时丢弃 error、失败时把 output 置空 → 回放/落库失真。
        // 改为始终保留 output，并单独存 error，同时把原始 result 的其余字段一并携带，避免丢字段。
        result: {
          ...(result && typeof result === "object" && !Array.isArray(result) ? result : {}),
          success,
          output,
          error: success ? undefined : (errorText || undefined),
        },
        stepId: currentStep?.stepId,
        stepTitle: currentStep?.stepTitle,
        stepIndex: currentStep?.stepIndex,
      });
      try {
        const mgr = this.getSessionMgr();
        if (mgr) {
          const persistedToolCallId = event.toolCallId || crypto.randomUUID();
          mgr.recordToolCall({
            id: persistedToolCallId,
            sessionId,
            messageId: null,
            stepId: currentStep?.stepId ?? null,
            planId: currentStep?.planId ?? null,
            turn: null,
            toolName: event.toolName || "",
            requestJson: JSON.stringify(event.params || {}),
            responseJson: JSON.stringify(event.result || {}),
            status: success ? "success" : "error",
            errorText: success ? null : (errorText || null),
            durationMs: 0,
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
      logger.info("agent", `[规划] 会话 ${sessionId} 计划已生成 planId=${event.planId} 共 ${event.steps?.length ?? 0} 步`);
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
        final: true,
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
      logger.info("agent", `[规划] 会话 ${sessionId} 计划再拆分（${event.steps?.length ?? 0} 步）reason=${event.reason || "未说明"}`);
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
      // #60:关键操作日志——步骤状态流转
      logger.info(
        "agent",
        `[步骤] 会话 ${sessionId} #${(event.stepIndex ?? 0) + 1} ${event.status}${event.detail ? "：" + String(event.detail).slice(0, 60) : ""}`,
      );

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
      logger.warn("agent", `[暂停] 会话 ${sessionId} 任务暂停 reason=${event.reason || event.message || "未知"}`);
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
        final: true,
      } as WSMessage);

      return;
    }

    // 统一中断-恢复（HITL，决策①，§4.6）：转发 interrupt 给前端 InterruptCard，
    // 并落 task_interrupts(pending) 供回放/审计（resolve 时再更新为 resolved）。
    if (event.type === "interrupt") {
      // #60:关键操作日志——HITL 授权挂起（类型+标题截断）
      const itTitle = String(event.title || event.message || "").slice(0, 40);
      logger.info("agent", `[授权] 会话 ${sessionId} 等待用户确认 kind=${event.kind || "?"}：${itTitle}`);
      this.emitInterruptToClient(sessionId, event);
      return;
    }

    if (event.type === "task_done") {
      logger.info("agent", `[计划] 会话 ${sessionId} 计划执行完成 planId=${event.planId} status=${event.status || "done"}`);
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
        final: true,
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
      wsMsg.tokensSource = event.tokensSource; // #58:token 口径标注透传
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
    // #192：会话级实例 —— 取消即丢弃该会话的半完成 agent，下次运行按 DB 历史重建
    this.agentRegistry.release(sessionId);
    this.contextComposers.delete(sessionId);
    // P1-3：不再删除 runPromises——删除会令下一 runAgent 误判「无在途」而并发驱动同一 AgentLoop 实例（双跑）。
    // 清理改由 guardedRun 的 p.finally() 在旧 run 真正结束后统一进行；此处仅置 cancelling 标志，
    // 让新到达的 runAgent 在途分支 await 旧 run 干净结束后再开新 run，彻底杜绝双驱。
    this.cancellingSessions_.add(sessionId);
    // RES-4：取消时一并清空排队消息与在途消息记录，避免取消后仍续跑
    this.messageQueue.delete(sessionId);
    this.queuedKeys.delete(sessionId);
    this.currentMessage.delete(sessionId);
  }

  /**
   * 单步重跑（§6.7 ↻）：同参重跑某工具，独立产出事件流推给前端。
   * 复用运行中的 AgentLoop.runSingleTool（含 HITL 授权与文件改动回调），不消耗 LLM。
   */
  async rerunTool(sessionId: string, toolName: string, params: Record<string, unknown>): Promise<void> {
    const agent: any = this.activeAgents.get(sessionId);
    if (!agent || typeof agent.runSingleTool !== "function") {
      this.emit("agentEvent", sessionId, {
        type: "error",
        content: "当前没有可重跑的运行实例",
        message: "当前没有可重跑的运行实例",
      } as WSMessage);
      return;
    }
    // #182：有挂起的中断卡片时禁止重跑。中断卡的语义是「流程停在这里等你的结果」，
    // 允许重跑等于让同一次运行被两条路径同时驱动：卡片还挂着、下面步骤却已经动了文件。
    if (typeof agent.hasPendingInterrupt === "function" && agent.hasPendingInterrupt()) {
      this.emit("agentEvent", sessionId, {
        type: "error",
        content: "当前有等待你响应的授权/追问卡片，请先完成它再重跑该步骤",
        // 前端 error 分支读 message（content 会被忽略）→ 两处都带，保证提示能显示出来
        message: "当前有等待你响应的授权/追问卡片，请先完成它再重跑该步骤",
      } as WSMessage);
      return;
    }
    // #188：本轮仍在执行时禁止重跑 —— 重跑与主循环会共用文件改动缓冲/工具中断控制器，
    // 表现为「重跑的文件改动算到主循环头上」「点停止只杀掉其中一条」。
    if (typeof agent.isRunning === "function" && agent.isRunning()) {
      this.emit("agentEvent", sessionId, {
        type: "error",
        content: "Agent 正在执行本轮任务，请等本轮结束后再重跑该步骤",
        message: "Agent 正在执行本轮任务，请等本轮结束后再重跑该步骤",
      } as WSMessage);
      return;
    }
    const transientMsg: any = { id: `rerun-${Date.now()}`, role: "assistant", content: "", toolResults: [] };
    try {
      for await (const event of agent.runSingleTool(toolName, params)) {
        await this.processAgentEvent(sessionId, event, transientMsg);
      }
    } catch (e: any) {
      const msg = `重跑失败: ${e?.message || e}`;
      this.emit("agentEvent", sessionId, { type: "error", content: msg, message: msg } as WSMessage);
    }
  }
}

/** 全局单例：所有路由/WS 共享同一个 AgentService 实例。 */
export const agentService = new AgentService();

