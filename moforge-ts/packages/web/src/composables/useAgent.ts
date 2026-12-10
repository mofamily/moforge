/**
 * useAgent - Web 版 Agent 通信钩子
 *
 * 通过 HTTP POST /api/chat/send 发起 Agent 请求，
 * 通过 WebSocket /ws/chat 接收实时事件流。
 */
import { ref, readonly, watch } from "vue";
import { ElMessage } from "element-plus";
import { useChatStore } from "../stores/chat";
import { useSettingsStore } from "../stores/settings";
import { useSessionStore } from "../stores/session";
import { useProjectStore } from "../stores/project";
import { useTaskStore } from "../stores/task";
import { useTimelineStore } from "../stores/timeline";
import { useActivityStore } from "../stores/activity";
import { useNotificationsStore } from "../stores/notifications";
import { useMessageQueueStore } from "../stores/messageQueue";
import type { SegStatus, SegTool, SegFile } from "../stores/activity";
import { createChatWS, chatApi } from "../api/chat";
import { getAuthHeaders } from "../api/auth";
import type { WSMessage, ChatInputImage, VisionContent, InterruptResponse, TimelineStepItem, TrustGrant } from "../types";
import type { ChatAttachment } from "../types/chat";
import type { ProjectFile } from "../types/project";
import type { ToolResult, TaskSummary } from "@moforge/core";
import { pushServerLog } from "../composables/logStore";
import { pushTrace, saveActivity, saveRoundSummary } from "../composables/traceStore";
/** #290：finish_reason 是 Provider 协议值，展示层翻译成中文，避免把 stop 误读成「停止/中断」。 */
function finishReasonText(raw: unknown): string {
  const v = String(raw || "").trim().toLowerCase();
  if (!v) return "已返回";
  const map: Record<string, string> = {
    stop: "完成",
    tool_calls: "调用工具",
    function_call: "调用工具",
    length: "输出截断",
    content_filter: "内容过滤",
    error: "失败",
    cancelled: "已取消",
    interrupt: "已中断",
  };
  return map[v] || v;
}

// 模块级共享状态 — 确保所有 useAgent 实例访问同一个 WS 连接和计时器
let currentWS: ReturnType<typeof createChatWS> | null = null;
let elapsedTimer: ReturnType<typeof setInterval> | null = null;
/** #95：当前在途（streaming）助手消息 id；用于「后台失联」时精准收敛该消息，避免 UI 永久「正在思考…」 */
let currentStreamingAssistantId: string | null = null;
/** #275（三轮审查 P1）：WS 代次计数器。每次新建连接 +1，onEvent 闭包捕获自己的代次；
 *  旧 WS 残留的迟到事件因代次过期被丢弃，杜绝其串扰新轮次状态机。 */
let wsEpoch = 0;
/** #95：失联看门狗定时器句柄 */
let livenessTimer: ReturnType<typeof setInterval> | null = null;
/** #95：连续命中「后端已不在运行」的轮询次数（需达阈值才收敛，防启动竞态/瞬断误判） */
let livenessMissCount = 0;
/** #260（二次审查 P1-3）：连续 queryFailed 次数。仅用于「状态未知」提示，绝不据此收敛/杀任务——
 *  queryFailed 只代表状态查询失败，不代表 agent 停止（#247）；杀任务必须由 WS close 等确定信号驱动。 */
let livenessQueryFailStreak = 0;
const LIVENESS_QUERYFAIL_MAX = 10; // 10 × 3s = 30s 持续失败 → 一次性提示，不收敛
/** #260-修正（三轮审查 P0）：一次性提示标记，避免每 3s 刷屏；后端恢复后清零。 */
let livenessQueryFailWarned = false;
/** 是否就绪（可作为初始态展示） */
const sharedIsReady = ref(true);
/** 是否有 Agent 任务正在运行 */
const sharedIsRunning = ref(false);
/** #24 用户手动停止后，抑制队列自动排空（避免「点了停止又自动发下一条」的违和） */
const sharedManualStop = ref(false);
/** 任务已运行时长（秒），由计时器累加 */
const sharedElapsed = ref(0);
/** 当前正在执行的工具名称（用于状态栏展示） */
const sharedActiveToolName = ref("");
/** 当前工具状态（running / awaiting_approval 等） */
const sharedActiveToolStatus = ref("");
/** 全局错误信息（展示给用户并转为人话提示） */
const sharedError = ref<string | null>(null);
/** 上下文用量统计（P2-7）：由 context_hint/context_usage 事件累积更新 */
const sharedContextUsage = ref<{
  /** 历史对话占用的 token */
  historyTokens: number;
  /** 本次检索召回注入的 token */
  retrievedTokens: number;
  /** 系统提示等固定上下文 token */
  contextTokens: number;
  /** 合计（≈ 单轮 prompt token） */
  totalTokens: number;
  /** 召回的历史轮次数量 */
  retrievedTurns: number;
  /** 召回涉及的话题 */
  topics: string[];
  /** #58:上一轮 LLM 调用真实用量（Provider 回传 usage 时才有；无则展示层按估算兜底） */
  measured?: {
    promptTokens: number;
    completionTokens: number;
    cachedTokens?: number;
  };
  /** #58 自适应阈值:估算/实测校准因子 EMA（factor = 真实 prompt / 估算 prompt，samples 为样本数） */
  calibration?: { factor: number; samples: number };
}>({
  historyTokens: 0,
  retrievedTokens: 0,
  contextTokens: 0,
  totalTokens: 0,
  retrievedTurns: 0,
  topics: [],
});
/** 是否正在自动重连（#113） */
const sharedReconnecting = ref(false);
/** 当前重连尝试次数（#113，用于提示条展示） */
const sharedReconnectAttempt = ref(0);
/** 问题1/§4.1：规划阶段进度状态（progress/heartbeat 事件），供空 streaming 占位显示「仍在思考」 */
const sharedPlanningStatus = ref("");
/** 最近一次用户消息内容（V3 重新生成功能使用） */
const sharedLastUserMessages = new Map<string, string>();
/** 本会话「记住的授权」列表（§4.8.2 信任管理面板） */
const sharedTrustGrants = ref<TrustGrant[]>([]);
/** 功能 D：进行中/已完成的子代理任务视图（供对话区「后台子任务」卡片展示，不阻断主对话流） */
export interface SubagentTaskView {
  taskId: string;
  label: string;
  status: "pending" | "running" | "done" | "failed";
  result?: string;
}
const sharedSubagentTasks = ref<Record<string, SubagentTaskView>>({});
/** #103 续：resumeWS 冷启动宽限期——窗口内看门狗静默收敛不补系统提示（打开已完成会话时快照滞后的场景，避免噪音） */
let resumeGraceUntil = 0;

/**
 * 给 Promise 加超时，避免当后端不可达 / WS 握手卡住时调用方永久挂起。
 * 超时后 reject，由上层 catch 统一复位 isRunning 等运行态，杜绝死锁。
 */
function withTimeout<T>(p: Promise<T>, ms: number, label: string): Promise<T> {
  return Promise.race([
    p,
    new Promise<T>((_, reject) =>
      setTimeout(() => reject(new Error(`${label}超时（${ms}ms）`)), ms),
    ),
  ]);
}

/**
 * 把任意字符串压成单行并截断，便于在操作流里展示文件/命令/结果摘要。
 */
/** 去掉后端进度占位里的 emoji/前缀，作为「任务拆解中」的副文本明细 */
function cleanPlanHint(msg?: string): string {
  return (msg || "").replace(/^[\u23f3\s]+/, "").trim();
}

/**
 * 截断文本：先压缩空白并 trim，超过 n 字符则截断加省略号（用于摘要/标题展示）。
 * @param s 原文
 * @param n 最大长度
 * @returns 截断后的文本
 */
function truncate(s: string, n: number): string {
  if (!s) return "";
  const t = s.replace(/\s+/g, " ").trim();
  return t.length > n ? t.slice(0, n) + "…" : t;
}

/**
 * 由工具名 + 参数推断「执行流」里展示的人话动作与目标。
 * 让对话区一眼能看懂 agent 刚才做了什么（读哪个文件、跑哪条命令），而非一堆原始工具名。
 */
function describeTool(name: string, params: any): { label: string; target: string } {
  const p = params || {};
  const path = p.path || p.file_path || p.filePath || p.target || "";
  const cmd = typeof p.command === "string" ? p.command : "";
  const query = p.query || p.pattern || p.regex || "";
  switch (name) {
    case "read_file": return { label: "读取文件", target: path };
    case "write_file": return { label: "写入文件", target: path };
    case "edit_file":
    case "patch_file":
    case "apply_patch": return { label: "编辑文件", target: path };
    case "bash":
    case "run_command":
    case "exec":
    case "shell":
    case "terminal":
    case "background_terminal": return { label: "终端命令", target: cmd || name };
    case "search":
    case "grep":
    case "search_files":
    case "ripgrep": return { label: "搜索内容", target: query || path };
    case "list_files":
    case "list_dir":
    case "list_directory": return { label: "列出目录", target: path };
    case "glob":
    case "find_files": return { label: "查找文件", target: query || path };
    default: return { label: "调用工具", target: name + (path ? " · " + path : "") };
  }
}

/** 安全地把任意对象序列化为可读 JSON 文本（失败则回退 String） */
function safeJsonText(v: unknown): string | undefined {
  if (v == null) return undefined;
  try {
    return JSON.stringify(v, null, 2);
  } catch {
    return String(v);
  }
}

/** 已出现过 SUMMARY 标记的消息集合：标记之后的文本属「本轮总结」，不再进执行流（避免与总结卡重复） */
const summaryStarted = new Set<string>();

/** P1-1：队列排空 watch 只需注册一次（模块级单例），避免 switchSession 等 store 动作反复调用 useAgent 泄漏 watcher */
let queueDrainWatcherRegistered = false;
// #219：失败态已下沉到 QueuedMessage.status（显式标记 + 用户可重试），不再用模块级 id 静默拉黑。

/**
 * #55 task_done → done 收尾兜底：复杂任务（executePlan）的轮末总结（round_summary，最长 8s）
 * 期间前端不再提前置 isRunning=false（统一由 server 在总结完成后补发的 done 收尾）。
 * 若 server 端异常始终不发 done，该定时器到期强制收尾，避免 isRunning 卡 true 阻塞队列与输入。
 */
// #99：轮末 LLM 总结上限放宽到 90s（见 server SUMMARY_MAX_WAIT_MS），本兜底须高于该值，
// 确保 done 始终先于前端兜底定时器到达（保持 #55 时序），避免长总结期间状态被过早翻成「就绪」。
const TASK_DONE_FALLBACK_MS = 120000;
/**
 * #249（扫描 P1-3）：由单例改为按 assistantId 索引的 Map。
 * 单例下两会话交替会互相 clear 掉对方兜底，isRunning 可能永久卡 true；
 * Map 下每条在途 assistant 消息各自持有兜底，只在自己的终态/清理点清除。
 */
const taskDoneFallbackTimers = new Map<string, ReturnType<typeof setTimeout>>();

/**
 * 合成「简单模式」本轮结果汇总（设计文档 Issue C）。
 * 简单模式 core 仅 `yield { type: "done" }`，无 `task_done` / `summary`，故前端根据执行流 + 助手最终回答
 * 合成一张结构化 `TaskSummary`，写入逐轮容器（按助手消息 id），使对话区该轮末尾出现独立汇总卡。
 */
/** #41-问题1：带 pending 标记的总结（前端本地扩展，core 的 TaskSummary 不含该字段） */
type TaskSummaryWithPending = TaskSummary & { pending?: boolean };

/**
 * #41-问题1：构造「总结生成中」的骨架占位。
 * overview 留空、stats 归零，配合 TaskSummaryCard 的 pending 态渲染骨架；
 * 服务端 round_summary 实体事件到达后被覆盖。
 */
function buildPendingSummary(): TaskSummary {
  return {
    overview: "",
    stats: { total: 0, done: 0, failed: 0, skipped: 0 },
    sections: [],
    pending: true,
  } as TaskSummaryWithPending;
}

/**
 * 组装「本轮执行报告」：以**轮末 LLM 结构化总结**（round_summary）为主，融合执行流统计与本地文件改动。
 *
 * 设计变更（#75，用户反馈「总结卡与正文重复」）：
 *  - 此前 overview 优先级含「agent 正文兜底」，导致纯问答轮/正文长的轮次里，总结卡 ≈ 正文副本，
 *    同一段话在对话区出现两次。
 *  - #75 起：① 删掉 answer 兜底（正文不再进 overview）；② **无过程轮直接返回 null 不产卡**
 *    （无工具段、无文件改动、且无结构化总结与既有总结 = 纯问答轮，答案即正文）。
 *  现优先级：① 结构化 overview（LLM 轮末 summary）→ ② 既有 overview。
 *
 * 与既有 round_summary / task_done / done 三处来源合并，且对到达顺序不敏感：
 * 无论 round_summary（大模型）与 task_done（步骤式）谁先到，都按上述优先级取 overview。
 *
 * @param messageId 本回合助手消息 id
 * @param structured 结构化总结（task_done / round_summary 携带）；缺省时按执行流本地合成
 * @returns 本轮执行报告；纯问答轮（无过程）返回 null 表示无需产卡
 */
function composeFinalSummary(messageId: string, structured?: TaskSummary): TaskSummary | null {
  const act = useActivityStore();
  const tStore = useTaskStore();
  const segs = act.get(messageId);
  const tools = segs.filter((s): s is SegTool => s.kind === "tool");
  const failed = tools.filter((s) => s.status === "error" || s.status === "rejected").length;
  const fileSegs = segs.filter((s): s is SegFile => s.kind === "file");
  const existing = tStore.roundSummaries.get(messageId);

  // #75：无过程轮（纯问答）不产卡——答案即上方正文，卡片只会造成重复。
  // 判据：既无结构化/既有总结，又无任何工具段与文件改动 = 本轮只在「对话」，没有「执行过程」。
  const hasProcess = !!structured || !!existing || tools.length > 0 || fileSegs.length > 0;
  if (!hasProcess) return null;

  // overview 取值优先级（#75：删除「agent 正文兜底」，杜绝总结卡复述正文）：
  // ① 结构化 overview（LLM 归纳，专为归纳过程而生）→ ② 既有 overview → ③ 空（由前端按情况显示）。
  const structuredOverview = structured?.overview?.trim() || "";
  const existingOverview = existing?.overview?.trim() || "";
  const overview = structuredOverview || existingOverview || "";
  // #187：后端已用 summaryMaxTokens 约束产出，前端不再二次截断。
  // 此前这里硬切 6000 字 —— 正好把「解除 900 字上限」后的长报告砍掉大半，属于自相矛盾的限制。
  const safeOverview = overview;

  // 本地重建：文件改动 + 失败工具；再与结构化/既有 sections 合并去重
  const localSections: TaskSummary["sections"] = [];
  if (fileSegs.length > 0) {
    localSections.push({
      severity: "ok",
      title: `文件改动 ${fileSegs.length} 个`,
      detail: fileSegs.map((f) => f.path).join("、"),
    });
  }
  if (failed > 0) {
    localSections.push({
      severity: "critical",
      title: `${failed} 个工具调用失败`,
      detail: tools
        .filter((s) => s.status === "error" || s.status === "rejected")
        .map((s) => s.label + (s.target ? " · " + s.target : ""))
        .join("、"),
    });
  }
  const seen = new Set<string>();
  const sections: TaskSummary["sections"] = [];
  for (const s of [...localSections, ...(structured?.sections || []), ...(existing?.sections || [])]) {
    const key = `${s.severity}|${s.title}|${s.detail}`;
    if (seen.has(key)) continue;
    seen.add(key);
    sections.push(s);
  }

  // #94：stats 取值优先级（防御空兜底）：结构化/既有总结若 stats.total=0（LLM 超时落库的空卡）
  // 但有真实执行段（tools.length>0），则回落到本地按执行流实算的次数，避免卡片恒显 0 次（用户反馈）。
  const localStats: TaskSummary["stats"] = {
    total: tools.length,
    done: tools.length - failed,
    failed,
    skipped: 0,
  };
  const stats: TaskSummary["stats"] =
    (structured?.stats && structured.stats.total > 0) ? structured.stats
    : (existing?.stats && existing.stats.total > 0) ? existing.stats
    : localStats;

  const decisions =
    structured?.decisions && structured.decisions.length
      ? structured.decisions
      : existing?.decisions && existing.decisions.length
        ? existing.decisions
        : undefined;

  // #101-A：内容为空的卡（无正文、无分节、无决策，只剩「总计 N 完成 N」）不产卡——
  // 无任何信息量、观感像坏了，且会被 done 处理器落库污染（刷新回放仍空）。
  // 与 #75「无过程不产卡」同一哲学：没有可归纳的内容就不该冒出一张卡。
  if (!safeOverview && sections.length === 0 && !(decisions && decisions.length)) {
    return null;
  }

  return {
    overview: safeOverview,
    stats,
    sections,
    decisions,
    outcome: structured?.outcome || existing?.outcome || "done",
    // #186：透传「未归纳」标记，否则合并后卡片又变回与真归纳同外观
    unsummarized: structured?.unsummarized ?? existing?.unsummarized,
  };
}

/**
 * #101-A：判定「内容为空的总结」——无正文、无分节、无决策，仅剩统计数字的空壳卡。
 * 既用于 composeFinalSummary 前置拦截，也用于 done 落库前守卫（防把空壳写进 DB / replay）。
 */
function isContentFreeSummary(s: TaskSummary | TaskSummaryWithPending | null | undefined): boolean {
  if (!s) return true;
  const hasOverview = !!(s.overview && s.overview.trim());
  const hasSections = !!(s.sections && s.sections.length);
  const hasDecisions = !!(s.decisions && s.decisions.length);
  return !hasOverview && !hasSections && !hasDecisions;
}

/** 向后兼容：简单模式（无结构化总结）下由执行流本地合成详细报告；纯问答轮返回 null */
function buildSimpleSummary(assistantId: string): TaskSummary | null {
  return composeFinalSummary(assistantId);
}

/**
 * 把 WS 事件流按「真实发生顺序」落成对话区执行段（ExecSeg）——取代任务卡方案的核心。
 * 设计为在 sendMessage / resumeWS 两个 onEvent 回调顶部统一调用，避免重复分支。
 *
 * 关键不变量：同一条 assistant 消息内，段序列的顺序 == 事件发生顺序，
 * 因此渲染时文本段与工具段天然交错（思考→工具→思考→工具…），
 * 而不是像旧实现那样把本轮所有工具调用堆到对话末尾。
 *
 * @param msg 单条 WS 事件
 * @param messageId 本轮 assistant 消息 id（执行流按此归类）
 */
/**
 * #243：执行流增量落库（节流）。
 *
 * 原设计只在 done/error/task_done 等终态由 finalizeStream 一次性 POST 落库（activity.ts），
 * 前端若卡住、刷新、断连错过终态，该轮执行流就永久丢失：刷新后 load() 回放为空，
 * ChatPanelV3 回退 MessageBubbleV2 → 正文全展示、工具卡堆末尾（用户 11-28 截图现象）。
 * 这里在实时事件到达时按固定间隔把当前段序列快照落库；终态 finalizeStream 仍全量覆盖，
 * 两者对同一 messageId 是幂等覆盖，不会互相污染。
 */
const ACTIVITY_FLUSH_MS = 5000;
let activityFlushTimer: ReturnType<typeof setTimeout> | null = null;
// #244（扫描 P2-3）：由单例改为 Map——单例下高频事件/交错轮次会让后一个 messageId 覆盖前一个，
// 导致被覆盖的轮次这 5 秒窗口内完全没有增量落库。
const activityFlushTargets = new Map<string, { sessionId: string; messageId: string }>();

/** 立即冲刷全部挂起的增量落库（开新一轮前调用，防止上一轮未落库段被新 id 覆盖） */
function flushActivityNow(): void {
  if (activityFlushTimer) {
    clearTimeout(activityFlushTimer);
    activityFlushTimer = null;
  }
  if (!activityFlushTargets.size) return;
  const targets = [...activityFlushTargets.values()];
  activityFlushTargets.clear();
  try {
    const actStore = useActivityStore();
    for (const target of targets) {
      // 该轮已到终态 → finalizeStream 已用收敛后的段全量落库，跳过旧快照避免反向覆盖
      if (actStore.terminalOutcome[target.messageId]) continue;
      const segs = actStore.get(target.messageId);
      if (!segs.length) continue;
      // #244（扫描 P0-2）：saveActivity 现在返回布尔，失败留 console.warn 便于定位；
      // 不阻断主流程，终态 finalizeStream 仍会再试一次。
      void saveActivity(target.sessionId, target.messageId, segs).then((ok) => {
        if (!ok) console.warn(`[useAgent] 执行流增量落库失败 message=${target.messageId}（终态将重试）`);
      });
    }
  } catch {
    /* 增量落库失败不阻断主流程；终态 finalizeStream 仍会再试一次 */
  }
}

function scheduleActivityFlush(sessionId: string, messageId: string): void {
  if (!sessionId || !messageId) return;
  activityFlushTargets.set(messageId, { sessionId, messageId });
  if (activityFlushTimer) return;
  activityFlushTimer = setTimeout(flushActivityNow, ACTIVITY_FLUSH_MS);
}

/** 会向执行流写入/更新段、值得触发增量落库的事件类型（纯状态类不触发） */
const ACTIVITY_FLUSH_TYPES = new Set([
  "thinking", "text", "tool_start", "tool_end", "task_step", "task_plan",
  "file_changed", "interrupt", "cost_update",
]);

function recordSegments(msg: WSMessage, messageId: string) {
  const act = useActivityStore();
  // #1209-4：记录本事件之前已有段数；事件处理结束后只给新增段打服务端序号。
  const segCountBefore = act.get(messageId).length;
  const clip = (value: unknown, max = 1600): string => {
    const s = String(value ?? "");
    return s.length > max ? `${s.slice(0, max)}…` : s;
  };
  /** #1209-3：按内容形态分型，JSON 做缩进格式化，纯文本原样保留（不截断）。 */
  const payloadPart = (title: string, raw: unknown) => {
    const text = String(raw ?? "");
    const trimmed = text.trim();
    if (trimmed && (trimmed.startsWith("{") || trimmed.startsWith("["))) {
      try {
        return { title, kind: "json" as const, content: JSON.stringify(JSON.parse(trimmed), null, 2) };
      } catch {
        // #1210：请求体以 {/[ 开头但解析失败 = 轨迹预览被 core 截断（不再是合法 JSON）。
        // 明确标注原因，避免用户误以为"JSON 展示坏了"；完整请求体已在服务端日志/DB 原始记录里。
        return { title, kind: "text" as const, content: `[轨迹预览被截断，非完整 JSON]\n${text}` };
      }
    }
    return { title, kind: "text" as const, content: text };
  };
  switch (msg.type) {
    case "trace": {
      // #208：模型调用结果进对话区执行流。
      // 此前 trace 事件只 pushTrace 给 TracePanel，recordSegments 完全没接收；
      // #204 只在 error 分支补一条兜底，正常轮的「调用模型」依旧空白。
      // agent_trace 实证 llm_request 577 / llm_response 572，响应字段齐全 —— 是展示层缺口。
      const entry = (msg as any).entry as Record<string, any> | undefined;
      if (!entry) break;
      if (entry.kind === "llm_request") {
        const id = `llm:${entry.id || entry.ts || Date.now()}`;
        const req = entry.requestMeta as Record<string, any> | undefined;
        // #287：请求侧元数据落到 detail，响应到达后在原地保留，避免「调用模型」只有一行摘要。
        const requestDetail = [
          `模型：${entry.model || "未知"}`,
          entry.turn ? `轨迹轮次：#${entry.turn}` : "",
          entry.ts ? `时间：${String(entry.ts)}` : "",
          `工具数量：${entry.toolsCount ?? 0}`,
          req?.method || req?.url ? `HTTP：${req?.method || "POST"} ${req?.url || ""}` : "",
          // #1210：请求头已由 core 脱敏落库（Authorization=Bearer ***），此前只显示 method/url，
          // 导致重开窗口看不到请求头。现把 headers 一并展示，与落库数据一致。
          req?.headers && typeof req.headers === "object"
            ? `请求头：${JSON.stringify(req.headers, null, 2)}`
            : "",
        ].filter(Boolean).join("\n");
        act.upsertMeta(messageId, {
          kind: "meta",
          id,
          tag: "llm",
          label: "调用模型",
          target: `${entry.model || "模型"} · 请求已发出`,
          status: "running",
          detail: requestDetail,
          detailParts: req?.bodyPreview ? [payloadPart("请求体", req.bodyPreview)] : [],
        });
      } else if (entry.kind === "llm_response") {
        // Agent 循环串行：request → response → tools → 下一次 request，
        // 因此响应到达时最后一条 running 的 llm: 段就是它对应的请求。
        const list = act.get(messageId);
        let idx = -1;
        for (let i = list.length - 1; i >= 0; i--) {
          const seg = list[i] as any;
          if (seg.kind === "meta" && typeof seg.id === "string"
              && seg.id.startsWith("llm:") && seg.status === "running") {
            idx = i;
            break;
          }
        }
        const existing = idx >= 0 ? (list[idx] as any) : undefined;
        const requestDetail = typeof existing?.detail === "string" ? existing.detail : "";
        const detailParts: Array<{ title: string; kind: "json" | "text"; content: string }> =
          Array.isArray((existing as any)?.detailParts) ? [...(existing as any).detailParts] : [];
        const usage = entry.tokenUsage || {};
        const resp = entry.responseMeta as Record<string, any> | undefined;
        // #1209-3：模型 id / 时间 / token 直接上提到「调用模型」这一行，
        // 不再要求用户展开详情才能看到基本信息。
        const inlineModel = String(resp?.model || entry.model || "").trim();
        const bits: string[] = [];
        if (inlineModel) bits.push(inlineModel);
        if (entry.ts) bits.push(String(entry.ts).replace("T", " ").slice(0, 19));
        bits.push(finishReasonText(entry.finishReason));
        if (usage.total) bits.push(`tok ${usage.total}`);
        if (entry.toolCallsCount) bits.push(`工具调用 ${entry.toolCallsCount}`);
        if (entry.error) bits.push(`错误 ${String(entry.error).slice(0, 80)}`);
        else if (entry.completionPreview) bits.push(`正文 ${String(entry.completionPreview).length} 字`);
        const failed = entry.finishReason === "error" || !!entry.error;
        if (entry.completionPreview) detailParts.push(payloadPart("模型输出", entry.completionPreview));
        const result: any = {
          kind: "meta",
          id: idx >= 0 ? (list[idx] as any).id : `llm:orphan:${entry.id || entry.ts || Date.now()}`,
          tag: "llm",
          label: "调用模型",
          target: bits.join(" · "),
          status: failed ? "error" : "done",
          // #1209-4：原地替换保留服务端序号，排序不会因响应到达而漂移。
          seq: (existing as any)?.seq,
          // #286 + #287：请求元数据、响应元数据、单次 token、模型输出预览统一可展开核对
          detail: [
            requestDetail,
            `结束原因：${finishReasonText(entry.finishReason)}${entry.finishReason && String(entry.finishReason) !== finishReasonText(entry.finishReason) ? `（协议值 ${String(entry.finishReason)}）` : ""}`,
            resp?.id ? `响应 ID：${String(resp.id)}` : "",
            resp?.model ? `响应模型：${String(resp.model)}` : "",
            resp?.created && Number.isFinite(Number(resp.created)) && Number(resp.created) > 0
              && Number(resp.created) * 1000 <= 8.64e15 // #1210 审查：Date 有效范围上限，防超大值仍抛 RangeError
              ? `响应时间：${new Date(Number(resp.created) * 1000).toISOString()}`
              : "",
            `工具调用：${entry.toolCallsCount ?? 0} 个`,
            usage.prompt ? `prompt tokens：${usage.prompt}` : "",
            usage.completion ? `completion tokens：${usage.completion}` : "",
            usage.total ? `合计 tokens：${usage.total}` : "",
            usage.cache ? `缓存命中 tokens：${usage.cache}` : "",
            usage.estimated ? "token 口径：估算（Provider 未回传 usage）" : "token 口径：Provider 实测",
            entry.error ? `错误：\n${clip(entry.error, 1200)}` : "",
          ].filter(Boolean).join("\n"),
          detailParts,
        };
        if (idx >= 0) {
          // #1210 审查 P1：整段替换会换掉对象引用，AgentActivity 的 WeakMap 折叠态丢失；
          // 若 cost_update 先到，计费字段也会被覆盖。与 upsertMeta / cost_update 同口径原地合并。
          Object.assign(list[idx], result);
        } else act.upsertMeta(messageId, result);
      }
      break;
    }
    // #1209-4：cost_update 是对「模型调用」的计费汇总，必须挂在调用模型节点上。
    // 旧实现落成独立 cost 段，按事件到达顺序常出现在工具调用之后，级联关系完全错位。
    case "cost_update": {
      const inT = msg.inputTokens || 0;
      const outT = msg.outputTokens || 0;
      const cost = Number(msg.estimatedCostUsd || 0);
      const source = msg.tokensSource === "measured" ? "Provider 实测"
        : msg.tokensSource === "mixed" ? "部分实测 + 部分估算"
        : msg.tokensSource === "estimated" ? "字符估算"
        : "未标注";
      const list = act.get(messageId);
      let llmIdx = -1;
      for (let i = list.length - 1; i >= 0; i--) {
        const seg = list[i] as any;
        if (seg.kind === "meta" && String(seg.id || "").startsWith("llm:")) { llmIdx = i; break; }
      }
      const costLine = `本轮累计计费：${inT}+${outT} tok · ${cost.toFixed(6)} · ${source}`;
      if (llmIdx >= 0) {
        const seg = list[llmIdx] as any;
        const detail = String(seg.detail || "").split("\n").filter((l) => !l.startsWith("本轮累计计费："));
        // 保留对象引用：AgentActivity 的 WeakMap 以段对象为 key，替换引用会丢折叠态。
        Object.assign(seg, {
          detail: [...detail, costLine].filter(Boolean).join("\n"),
          cost: { inputTokens: inT, outputTokens: outT, costUsd: cost, source },
          tokenTotals: { inputTokens: inT, outputTokens: outT, costUsd: cost },
        });
      } else {
        act.upsertMeta(messageId, {
          kind: "meta",
          id: "cost",
          tag: "cost",
          label: "计费信息",
          target: `累计 ${inT}+${outT} tok · ${cost.toFixed(6)} · ${source}`,
          status: "done",
          detail: costLine,
        });
      }
      break;
    }
    case "injection":
      // #1209-9：中途补充提升为执行流一等节点（独立 tag + 完整内容 + 时间/来源字段）。
      // 它属于当前问答组，不再只是右侧聊天记录里孤零零的一条用户气泡。
      act.upsertMeta(messageId, {
        kind: "meta",
        id: `inject-${Date.now()}`,
        tag: "inject",
        label: "中途补充",
        target: (msg.content || "").slice(0, 80),
        status: "done",
        detail: [
          `补充内容：${msg.content || ""}`,
          `时间：${new Date().toISOString()}`,
          "来源：用户在执行中指定发送（已并入下一次 LLM 调用）",
        ].join("\n"),
      } as any);
      break;
    case "context_hint":
      // 上下文注入：固定 id "context" 复用同一行
      if (msg.hint) {
        const turns = msg.hint.turnCount || 0;
        const topics = (msg.hint.topics || []).join("、");
        const facts = (msg.hint as any).keyFactCount || 0;
        const recent = (msg.hint as any).recentCount || 0;
        const historyTokens = (msg.hint as any).historyTokens || 0;

        act.upsertMeta(messageId, {
          kind: "meta", id: "context", tag: "context", label: "检索上下文",
          // #1210 审查：recentCount 取自 memoryItems（知识库记忆条目），不是「历史窗口消息数」。
          // 旧文案把它标成「历史窗口 X 条」——未启用 RAG 时恒为 0，正是「检索上下文全 0」的第二个误读来源。
          // 历史窗口的真实指标是 historyTokens（recentMessages token），改用它展示；记忆条目单列并注明非对话轮数。
          target: `历史窗口 ≈${historyTokens} tok · RAG 召回 ${turns} 轮` + (topics ? " · " + topics : ""), status: "done",
          // #286：摘要之外保留可展开详情，避免节点只有一行摘要无从核对
          detail: [
            `历史窗口 token ≈${historyTokens}（最近对话直接入窗，字符估算）`,
            `系统 / 固定 token ≈${(msg.hint as any).systemTokens || 0}（system prompt + 话题摘要）`,
            `记忆条目：${recent} 条（知识库记忆，非对话轮数；未启用 RAG 时为 0）`,
            `RAG 召回轮次：${turns}（语义检索，未启用/无命中时为 0，属正常）`,
            `关键事实：${facts} 条`,
            topics ? `话题：${topics}` : "话题：无",
          ].join("\n"),
        });
      }
      break;
    case "task_plan":
      // 计划到达：把运行中的「任务拆解中」标记完成（含步数）
      if (msg.steps && msg.steps.length) {
        act.upsertMeta(messageId, {
          kind: "meta", id: "planning", tag: "plan", label: "已拆解",
          target: `共 ${msg.steps.length} 步`, status: "done",
        });
      }
      break;
    case "progress":
    case "heartbeat":
      // 任务拆解占位：固定 id "planning" 持续刷新。
      // #165：标签改按后端实际阶段区分。此前「正在分析需求…」与「正在规划执行步骤…」都渲染成
      // 「任务拆解中」，与右栏「暂无任务」并排出现时让用户误判为「说了拆却没拆」（实际还在意图分析）。
      act.upsertMeta(messageId, {
        kind: "meta", id: "planning", tag: "plan",
        label: planStageLabel(msg.message),
        target: cleanPlanHint(msg.message),
        status: "running",
      });
      break;
    case "thinking":
      // 仅 chat 期推理流进对话区执行流（plan/step 期推理归右栏）
      if (msg.phase === "chat" && msg.content) act.appendThinking(messageId, msg.content);
      break;
    case "text": {
      const raw = msg.content || "";
      if (!raw || isRetryNoise(raw)) break;
      const SUMMARY_MARK = "\u2063SUMMARY\u2063";
      const idx = raw.indexOf(SUMMARY_MARK);
      if (idx >= 0) {
        // 本轮总结由 TaskSummaryCard 呈现，执行流只保留标记之前的正文
        summaryStarted.add(messageId);
        const body = raw.slice(0, idx);
        if (body) act.appendText(messageId, body, msg.final);
      } else if (!summaryStarted.has(messageId)) {
        act.appendText(messageId, raw, msg.final);
      }
      break;
    }
    case "tool_start": {
      const toolName = msg.toolName || "工具";
      const { label, target } = describeTool(toolName, msg.params);
      // 用 toolCallId 作稳定 id，避免「授权二次触发 tool_start」产生重复段
      act.pushTool(messageId, {
        kind: "tool",
        id: msg.toolCallId || crypto.randomUUID(),
        toolName,
        label,
        target: truncate(target, 120),
        status: msg.requiresApproval ? "awaiting" : "running",
        input: safeJsonText(msg.params),
      });
      break;
    }
    case "tool_end": {
      const result = msg.result as ToolResult | undefined;
      const success = result?.success !== false;
      const out = typeof result?.output === "string"
        ? result.output
        : (typeof result === "string" ? result : (result ? JSON.stringify(result) : ""));
      const err = typeof result?.error === "string" ? result.error : undefined;
      // P2-7：结构化优先；无显式字段时仅当文本表达「用户主动拒绝/取消」才算 rejected，
      // 杜绝「连接被拒绝/拒绝访问」等真实失败被误判为用户拒绝。
      const explicitRejected = !!result && (result as any).rejected === true;
      const textualRejected = !success && /^(用户拒绝|用户已拒绝|拒绝执行|已拒绝执行|授权被拒绝|用户取消了|操作已取消)/.test((err || out || "").trim());
      const isReject = explicitRejected || textualRejected;
      if (msg.toolCallId) {
        // 正常结束：按 toolCallId 精确更新对应工具段
        act.updateTool(messageId, msg.toolCallId, {
          status: success ? "done" : (isReject ? "rejected" : "error"),
          output: success ? out : undefined,
          error: success ? undefined : (err || out),
        });
      } else if (isReject) {
        // 拒绝时 core 的 tool_end toolCallId 为空，无法精确匹配；
        // 退而求其次：标记本消息流中最后一个「待授权(awaiting)」工具段为 rejected，
        // 使对话区明确展示「用户拒绝执行」，而非被终态收敛误判为「成功」。
        const list = act.get(messageId);
        for (let i = list.length - 1; i >= 0; i--) {
          const s = list[i];
          if (s.kind === "tool" && s.status === "awaiting") {
            s.status = "rejected";
            s.error = err || out || "用户拒绝执行";
            break;
          }
        }
      }
      break;
    }
    case "task_step": {
      if (!msg.stepId) break;
      const status: SegStatus =
        msg.status === "completed" ? "done"
        : msg.status === "failed" ? "error"
        : msg.status === "pending" || msg.status === "skipped" ? "awaiting"
        : "running";
      // 步骤状态行（标题优先用后端下发的 stepDescription）
      act.upsertMeta(messageId, {
        kind: "meta", id: `step:${msg.stepId}`, tag: "step",
        label: msg.stepDescription || "执行步骤",
        target: status === "running" ? "执行中" : status === "done" ? "已完成" : status === "error" ? "失败" : "待执行",
        status,
      });
      // 步骤叙述文本（与既有 appendContent 一致；重试噪声不进对话区）
      if (msg.detail && !isRetryNoise(msg.detail)) {
        act.appendText(messageId, `${msg.detail}\n\n`);
      } else if (msg.status === "failed") {
        const reasonLine = (msg.detail || "未知错误").split("\n")[0].replace(/^步骤失败:\s*/, "");
        act.appendText(messageId, `⚠️ 步骤「${msg.stepDescription || "步骤"}」执行失败：${reasonLine}\n\n`);
      }
      break;
    }
    case "file_changed":
      if (msg.path && msg.diff != null) {
        act.pushFile(messageId, {
          kind: "file", path: msg.path, operation: msg.operation || "modify",
          additions: msg.additions || 0, deletions: msg.deletions || 0,
          diff: msg.diff, oldContent: msg.oldContent || "", newContent: msg.newContent || "",
        });
      }
      break;
    case "task_done":
    case "task_simple":
    case "done":
      act.closeText(messageId);
      break;
    case "error":
    case "task_pause": {
      act.closeText(messageId);
      const m = msg as any;
      const note = String(m.reason || m.message || (msg.type === "task_pause" ? "任务已暂停" : "运行失败"));
      // #1210：错误不再覆盖 planning 段——planning 位于执行流最开头，把错误写进去会让
      // 「运行出错」出现在整轮第一行（用户实测截图：开头和结尾各一份 402）。
      // 错误统一由本轮末尾的独立段承载；target 截断防长错误文案换行，全文放 detail 可展开。
      const shortNote = note.length > 50 ? note.slice(0, 50) + "…" : note;
      act.upsertMeta(messageId, {
        kind: "meta", id: "run_error", tag: "plan",
        label: msg.type === "task_pause" ? "任务已暂停" : "本轮失败",
        target: shortNote, status: "error",
        detail: note,
      });
      // #204 F + #1210：LLM 调用失败补「调用模型」结果段，但若 core 的 llm:* 段已记录该错误则不重复补。
      // agent_trace 的 request/response 已带 error 原文，避免执行流出现多份相同 402。
      const hasLlmError = act.get(messageId).some((seg: any) =>
        seg.kind === "meta" && String(seg.id || "").startsWith("llm:") && seg.status === "error");
      if (msg.type === "error" && !hasLlmError && /LLM|模型|Model|调用失败|404|401|403|402|超时|timeout/i.test(note)) {
        act.upsertMeta(messageId, {
          kind: "meta", id: "llm_call_result", tag: "plan",
          label: "调用模型",
          target: "无结果 · " + shortNote, status: "error",
          detail: note,
        });
      }
      break;
    }
    case "subagent_status": {
      // 功能 D：子代理进度卡片。更新共享视图，对话区据此渲染「后台子任务进行中」且不阻断主对话流。
      const m = msg as any;
      const id = m.taskId || "";
      if (id) {
        sharedSubagentTasks.value[id] = {
          taskId: id,
          label: typeof m.label === "string" ? m.label : "子任务",
          status: (m.status || "pending") as SubagentTaskView["status"],
          result: typeof m.result === "string" ? m.result : undefined,
        };
      }
      break;
    }
    default:
      break;
  }
  // #1209-4：只给本次新增段打序号，已存在段（如 llm_response 原地替换）保留原序号。
  const seq = Number((msg as any).seq) || 0;
  if (seq) {
    const after = act.get(messageId);
    for (let i = segCountBefore; i < after.length; i++) {
      if (!(after[i] as any).seq) (after[i] as any).seq = seq;
    }
    act.restoreOrder(messageId);
  }
}

/**
 * Agent 会话组合式：聚合共享运行状态（isRunning/isReady/error/活跃工具）与 chat/settings store，向上层暴露发送/取消等能力。
 * @returns 组合式暴露的响应式状态与方法
 */
/** #219：供「记忆中心」读取本轮召回轮数的共享状态（不要求组件调用 useAgent，避免副作用）。 */
export const sharedMemoryRecall = readonly(sharedContextUsage);

export function useAgent() {
  const isReady = sharedIsReady;
  const isRunning = sharedIsRunning;
  const elapsed = sharedElapsed;
  const activeToolName = sharedActiveToolName;
  const activeToolStatus = sharedActiveToolStatus;
  const error = sharedError;
  const chatStore = useChatStore();
  const settingsStore = useSettingsStore();
  const sessionStore = useSessionStore();
  const projectStore = useProjectStore();
  const queueStore = useMessageQueueStore();
  const taskStore = useTaskStore();
  const timelineStore = useTimelineStore();
  const activityStore = useActivityStore();
  const notificationsStore = useNotificationsStore();

  /**
   * #249（扫描 P1-3）：清除 task_done 兜底定时器。
   * 不传 assistantId = 清全部（新一轮/切会话/取消等全局收尾点）；传 id = 只清该在途轮，
   * 避免两会话交替时互相清掉对方兜底。
   */
  function clearTaskDoneFallback(assistantId?: string) {
    if (assistantId) {
      const t = taskDoneFallbackTimers.get(assistantId);
      if (t) clearTimeout(t);
      taskDoneFallbackTimers.delete(assistantId);
      return;
    }
    for (const t of taskDoneFallbackTimers.values()) clearTimeout(t);
    taskDoneFallbackTimers.clear();
  }

  /** task_done/task_simple 之后、done 之前挂兜底；到期按「后端已结束但完成事件丢失」收敛。 */
  function armTaskDoneFallback(sessionId: string, assistantId: string) {
    clearTaskDoneFallback(assistantId);
    const timer = setTimeout(() => {
      taskDoneFallbackTimers.delete(assistantId);
      if (currentStreamingAssistantId !== assistantId) return;
      // quiet 收敛：后端权威状态已无在途运行，仅事件丢失；不误报「连接中断」。
      convergeDeadRun(sessionId, "完成事件超时未达，已按后端权威状态恢复界面。", { quiet: true });
      // 兜底收敛也要保住本轮总结：优先用已到达的 LLM 总结，否则按执行流本地合成并落库。
      const existing = taskStore.roundSummaries.get(assistantId);
      const sum = existing && !(existing as any).pending && !isContentFreeSummary(existing)
        ? existing
        : buildSimpleSummary(assistantId);
      if (sum) {
        taskStore.setRoundSummary(assistantId, sum);
        void saveRoundSummary(sessionId, assistantId, sum, { terminal: true }).then((ok) => {
          if (!ok) console.warn(`[useAgent] 兜底总结落库失败 message=${assistantId}`);
        });
      }
      projectStore.loadFileTree();
      projectStore.bumpChangesVersion();
    }, TASK_DONE_FALLBACK_MS);
    taskDoneFallbackTimers.set(assistantId, timer);
  }

  /**
   * #250（扫描 P1-1）：done/error/task_pause 的公共收尾。
   * sendMessage 与 resumeWS 曾各写一遍，长期出现「resume 缺 timeline/activeTool/confirm 清理、
   * error 忘停计时器、cancelled 任务 120 秒后才复位」等不对称问题；统一走这里从结构上消除分叉。
   */
  function finalizeRunTerminal(
    sessionId: string,
    assistantId: string,
    outcome: "done" | "error" | "pause",
    opts: {
      cancelled?: boolean;
      closeWS?: boolean;
      systemMessage?: string;
      refreshProject?: boolean;
      notify?: boolean;
    } = {},
  ) {
    clearTaskDoneFallback(assistantId);
    // #262（二次审查 P2-2）：pause 也是非成功终态——失败步骤（含 step_failed 缺省的授权暂停）
    // 必须标 error，否则 activity.ts 把 running/awaiting 工具段收敛成 done，错误步骤显示成「成功」。
    // #1209-6：本轮耗时与累计 token 作为执行流节点落库（随既有 agent_activity 终态写入持久化）。
    try {
      let inTok = 0, outTok = 0, costUsd = 0;
      for (const seg of activityStore.get(assistantId) as any[]) {
        const t = seg?.tokenTotals || seg?.cost;
        if (t && typeof t.inputTokens === "number") {
          inTok = t.inputTokens; outTok = t.outputTokens || 0; costUsd = t.costUsd || 0;
        }
      }
      const secs = Math.max(0, Number(elapsed.value) || 0);
      const fmtDur = (v: number) => v < 60 ? v.toFixed(1) + "s"
        : v < 3600 ? Math.floor(v / 60) + "m" + Math.round(v % 60) + "s"
        : Math.floor(v / 3600) + "h" + Math.round((v % 3600) / 60) + "m";
      // #1210 审查：本轮统计段也补 seq（取现有最大 seq + 1），避免它成为唯一无 seq 段、
      // 在终态后若有事件触发 restoreOrder 时让守卫整体失败。排在本轮最末，符合语义。
      const segsNow = activityStore.get(assistantId) as any[];
      const maxSeq = segsNow.reduce((m, s) => Math.max(m, Number(s?.seq) || 0), 0);
      activityStore.upsertMeta(assistantId, {
        seq: maxSeq + 1,
        kind: "meta", id: "run-metrics", tag: "step", label: "本轮统计",
        target: `耗时 ${fmtDur(secs)}` + (inTok || outTok ? ` · tok ${inTok + outTok}` : ""),
        status: "done",
        detail: [
          `执行耗时：${fmtDur(secs)}`,
          `累计 token：${inTok}+${outTok} = ${inTok + outTok}`,
          costUsd ? `累计计费：${costUsd.toFixed(6)}` : "",
          "口径：前端计时 + 服务端 cost_update；历史轮无记录时显示 0",
        ].filter(Boolean).join("\n"),
      } as any);
    } catch { /* 统计失败不影响终态 */ }
    activityStore.finalizeStream(assistantId, outcome === "done" ? "done" : "error", sessionId);
    chatStore.updateMessage(assistantId, { streaming: false });
    timelineStore.setMessageStreaming(assistantId, false);
    chatStore.setStreaming(false);
    isRunning.value = false;
    currentStreamingAssistantId = null;
    stopElapsedTimer();
    activeToolName.value = "";
    activeToolStatus.value = "";
    chatStore.setPendingConfirmation(null);
    if (opts.closeWS !== false) {
      currentWS?.close();
      currentWS = null;
    }
    if (opts.notify !== false) {
      void notificationsStore.recordRunResult(
        outcome === "error"
          ? { runKey: assistantId, sessionId, level: "error", title: "任务失败", body: opts.systemMessage || "任务执行失败" }
          : opts.cancelled
            ? { runKey: assistantId, sessionId, level: "warn", title: "任务已取消", body: "本轮任务被用户取消。" }
            : { runKey: assistantId, sessionId, level: "success", title: "任务完成", body: "本轮任务已完成，点击查看结果。" },
      );
    }
    // #1209-2：消息由服务端落库，侧栏 store 不会自动更新 → 刷新该会话元信息。
    void sessionStore.refreshSessionMeta(sessionId);
    if (opts.systemMessage) chatStore.addMessage({ role: "system", content: opts.systemMessage });
    if (opts.refreshProject) {
      projectStore.loadFileTree();
      projectStore.bumpChangesVersion();
    }
  }

  /** done 终态的本轮总结兜底：已有真实总结则落库，否则按执行流合成后落库（send/resume 共用）。 */
  function persistDoneRoundSummary(sessionId: string, assistantId: string) {
    const existing = taskStore.roundSummaries.get(assistantId);
    const hasReal = !!existing && !(existing as any).pending && !isContentFreeSummary(existing);
    if (!hasReal) {
      const simple = buildSimpleSummary(assistantId);
      if (simple) taskStore.setRoundSummary(assistantId, simple);
      else taskStore.clearRoundSummary(assistantId);
    }
    const sum = taskStore.roundSummaries.get(assistantId);
    if (sum && !(sum as any).pending && !isContentFreeSummary(sum)) {
      void saveRoundSummary(sessionId, assistantId, sum, { terminal: true }).then((ok) => {
        if (!ok) console.warn(`[useAgent] done 总结落库失败 message=${assistantId}`);
      });
    }
  }

  /** 启动运行时长计时器（每 100ms 累加 0.1s） */
  function startElapsedTimer() {
    elapsed.value = 0;
    elapsedTimer = setInterval(() => { elapsed.value += 0.1; }, 100);
  }

  /** 停止并释放时长计时器 */
  function stopElapsedTimer() {
    if (elapsedTimer) {
      clearInterval(elapsedTimer);
      elapsedTimer = null;
    }
  }

  /** 将共享状态置为就绪（初始化入口） */
  function initialize() {
    isReady.value = true;
  }

  /**
   * 问题6 修复：运行态结束时统一清除「规划占位」(正在分析需求/正在思考)。
   * 此前仅在 text 事件清除 planningStatus，若规划期就出错/暂停/取消，该状态会残留，
   * 导致「对话都结束了但正在分析需求还在」的观感（用户反馈的 bug）。
   * 所有终态分支（error/task_done/task_pause/task_simple/done/close/cancel/cleanupWS）
   * 都会把 isRunning 置 false，故只需在此 watch 一次性兜底，无需逐个分支改。
   */
  if (!queueDrainWatcherRegistered) {
    queueDrainWatcherRegistered = true;
    watch(isRunning, (running) => {
      if (!running) {
        sharedPlanningStatus.value = "";
        // #24 回合结束：队列非空则短延迟后自动补发队首（sendMessage 完成后再触发本 watch，递归到空）。
        if (!sharedManualStop.value) {
          const sid = sessionStore.activeSessionId;
          if (sid) {
            queueStore.load(sid);
            if (queueStore.count(sid) > 0) {
              setTimeout(() => drainNext(), 500);
            }
          }
        }
        sharedManualStop.value = false;
      }
    });
  }

  /**
   * 确保存在一个有效会话 id：若无激活会话则新建，并始终用该 session
   * 重新初始化工作空间，保证后端 workspaceMap 收录本 session 及其文件树。
   *
   * @returns 当前会话 id
   */
  async function ensureSessionId(): Promise<string> {
    // 兜底工作目录：取本机真实默认目录（后端 /default-workspace），
    // 替代历史上不存在的 `/workspace` 占位路径，避免文件读取全空。
    const fallbackWs = projectStore.rootPath || (await projectStore.fetchDefaultWorkspace());

    let sessionId = sessionStore.activeSessionId;
    if (!sessionId) {
      const provider = settingsStore.activeProvider;
      const session = await sessionStore.createSession(
        `会话 ${(sessionStore.sessions.length || 0) + 1}`,
        fallbackWs,
        provider?.model || "unknown",
      );
      sessionId = session.id;
    }

    projectStore.setSessionId(sessionId);

    // 始终用新 session 重新关联工作空间，确保后端 workspaceMap 收录本 session
    const wsPath = projectStore.rootPath || fallbackWs;
    try {
      const initRes = await fetch("/api/project/init", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...getAuthHeaders() },
        body: JSON.stringify({ path: wsPath, workspaceId: sessionId }),
      });
      if (initRes.ok) {
        const data = await initRes.json();
        projectStore.setProject(data.rootPath || wsPath, data.name || "workspace", data.type || "unknown");
        projectStore.setFiles(data.files || []);
      }
    } catch { /* ignore */ }
    projectStore.loadFileTree();

    return sessionId;
  }

  /**
   * 把一张待发送的多模态图片上传到后端持久化目录（<dataPath>/uploads/<sessionId>/），
   * 返回附件元数据（含取回 URL）。失败抛出，由调用方降级为「仅内联发送、不持久化」。
   */
  async function uploadAttachment(sessionId: string, img: ChatInputImage): Promise<ChatAttachment> {
    const res = await fetch("/api/chat/upload", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...getAuthHeaders() },
      body: JSON.stringify({ sessionId, dataUrl: img.dataUrl, mime: img.file?.type || "" }),
    });
    if (!res.ok) {
      const b = await res.json().catch(() => ({}));
      throw new Error(b.error || `上传失败(${res.status})`);
    }
    return (await res.json()) as ChatAttachment;
  }

  /**
   * 发送一条用户消息并启动 Agent：校验配置后写入消息、建立 WebSocket、
   * 接收实时事件流，待连接就绪再发 HTTP 请求。
   *
   * @param content 文本消息内容
   * @param images 可选的多模态图片输入
   */
  async function sendMessage(content: string, images?: ChatInputImage[], extra?: string) {
    // P1-2：新一轮开始前清除上一轮遗留的 task_done 兜底定时器，避免误杀本轮
    clearTaskDoneFallback();
    // #252（扫描 P1-4）：sharedManualStop 由 watcher 在 isRunning 真正翻转时复位；
    // 若点停止时任务刚巧已结束（isRunning 已是 false），watcher 不会再触发，
    // 残留 true 会吞掉下一轮的队列排空——新一轮开始必须显式清零。
    sharedManualStop.value = false;
    // #24 运行中守卫：此前静默 return / 弹警告直接阻断输入。改为「入队」——
    // 用户可在 Agent 执行中继续补充信息或批量发消息，当前回合结束按 FIFO 自动补发。
    if (isRunning.value) {
      const sid = sessionStore.activeSessionId;
      if (!sid) {
        ElMessage.warning("请先选择工作目录再发送");
        return;
      }
      queueStore.enqueue(sid, content, images?.map((img) => ({ dataUrl: img.dataUrl })), { extra });
      ElMessage.success("已加入发送队列，当前任务完成后将自动发送");
      return;
    }

    // P2 斜杠命令：以 / 开头且不在运行中时，走本地命令处理（不发给 LLM）
    if (content.trim().startsWith("/")) {
      await handleSlashCommand(content.trim());
      return;
    }

    // P2 @文件提及注入：把消息中的 @相对路径 解析为文件内容并追加为代码块。
    // 用户气泡仍展示原始 @引用（literal），只有下发模型的 payload 携带文件正文。
    // #231/P07：@ 引用解析 + 附件/技能附加上下文合并，只进入下发 payload，
    // 用户气泡仍渲染原始 content（与 @ 引用既有口径一致）。
    const resolved = await resolveMentions(content);
    const outgoing = extra && extra.trim() ? `${resolved}\n\n${extra.trim()}` : resolved;

    const provider = settingsStore.activeProvider;
    if (!provider) {
      error.value = "请先在设置中配置模型";
      ElMessage.warning("未配置模型提供商，请先在顶栏或设置中选择一个厂商");
      console.warn("[useAgent] sendMessage 被拒绝：settingsStore.activeProvider 为空（模型未配置）");
      return;
    }
    if (!provider.keyConfigured) {
      error.value = "请先在设置中配置 API Key";
      ElMessage.warning("当前厂商尚未配置 API Key，请在设置中补全后再发送");
      console.warn(`[useAgent] sendMessage 被拒绝：provider "${provider.id}" 未配置 keyConfigured`);
      return;
    }

    const messageContent: string | VisionContent[] = images && images.length > 0
      ? [
          { type: "text" as const, text: outgoing },
          ...images.map((img): VisionContent => ({
            type: "image_url",
            image_url: { url: img.dataUrl, detail: "auto" },
          })),
        ]
      : outgoing;

    const sessionId = await ensureSessionId();

    // §多模态持久化：先把图片上传到后端磁盘 + 落库，拿到附件元数据（失败则降级为仅内联发送）
    let uploadMetas: ChatAttachment[] = [];
    if (images && images.length > 0) {
      try {
        uploadMetas = await Promise.all(images.map((img) => uploadAttachment(sessionId, img)));
      } catch (e) {
        console.warn("[useAgent] 多模态附件上传失败，降级为仅内联发送（不持久化）:", e);
        uploadMetas = [];
      }
    }

    // 首次对话时，自动用第一条用户消息的前几个字更新会话名称
    const currentSession = sessionStore.sessions.find((s) => s.id === sessionId);
    if (currentSession && /^会话 \d+$/.test(currentSession.name)) {
      const titleText = content.trim().replace(/\s+/g, " ").slice(0, 20);
      if (titleText) {
        sessionStore.updateSessionName(sessionId, titleText);
      }
    }

    chatStore.addMessage({
      role: "user",
      content,
      images: images?.map((img) => ({ dataUrl: img.dataUrl })),
      attachments: uploadMetas.length ? uploadMetas : undefined,
    });
    sharedLastUserMessages.set(sessionId, content);
    const userMessage = chatStore.messages[chatStore.messages.length - 1];
    if (userMessage) {
      timelineStore.setSession(sessionId);
      timelineStore.upsertMessage(userMessage);
    }
    chatStore.setStreaming(true);
    // #243：开新一轮前先冲刷上一轮挂起的增量落库，避免未落库段随新 id 覆盖丢失
    flushActivityNow();
    isRunning.value = true;
    startElapsedTimer();
    activeToolName.value = "";
    activeToolStatus.value = "";
    // 新一轮对话：清空上一次任务的计划/步骤/思考/总结/中断等临时态，待新事件逐个重建
    taskStore.clear();
    // #25 修复：子代理进度卡片（sharedSubagentTasks）是模块级共享状态，taskStore.clear() 不会清它，
    // 新一轮开始前必须清空，否则上一轮/上一次运行的后台子任务卡片会残留挂在对话区。
    sharedSubagentTasks.value = {};
    // P2-9/P2-10：本轮开始同样清空跨会话泄漏的后台子任务卡片与无界增长的 summaryStarted 集合
    summaryStarted.clear();
    // 方案 B（取代任务卡）：执行流按 assistant 消息 id 归类存储。新一轮会创建全新的
    // assistantId（见下方 addMessage），其执行流天然为空，故不再整体清空；仅在
    // assistant 消息创建后对其做 clearStream 兜底，避免复用 id 时残留旧段。
    error.value = null;
    // #115-6：用户主动开新一轮 = 清零冷启动宽限——此后运行死亡属真实中断，
    // 静默收敛提示不得被上一会话残留的宽限窗口吞掉。
    resumeGraceUntil = 0;
    sharedReconnecting.value = false;
    sharedReconnectAttempt.value = 0;
    // 问题1/§4.1：每次发消息重置规划占位状态
    sharedPlanningStatus.value = "";
    sharedContextUsage.value = {
      historyTokens: 0,
      retrievedTokens: 0,
      contextTokens: 0,
      totalTokens: 0,
      retrievedTurns: 0,
      topics: [],
    };

    const assistantId = chatStore.addMessage({
      role: "assistant",
      content: "",
      streaming: true,
    });
    // #95：记录在途助手消息，供失联看门狗精准收敛
    currentStreamingAssistantId = assistantId;
    const assistantMessage = chatStore.messages.find((message) => message.id === assistantId);
    if (assistantMessage) {
      timelineStore.upsertMessage(assistantMessage);
      timelineStore.setMessageStreaming(assistantId, true);
    }
    // 本轮回填执行流前清空（新 id 通常为空，这里兜底防残留/复用）
    activityStore.clearStream(assistantId);

    // #275（三轮审查 P1）：新建 WS 前先关旧 WS。取消/带计划 error 的终态分支
    // 故意 closeWS:false 保留旧 WS（等服务端总结后补发 done），若用户在其后立刻发新消息，
    // 旧 WS 的迟到 done 会命中新轮次状态机、关掉新 WS 并清空在途 id——新任务被摧毁。
    // 这里主动断掉旧连接（其事件监听器随 close 移除），新轮次只认自己的 WS。
    if (currentWS) { currentWS.close(); currentWS = null; }
    // #275（三轮审查 P1）：代次 +1——本闭包只处理本代 WS 的事件。
    const myEpoch = ++wsEpoch;
    currentWS = createChatWS(sessionId);
    // #95：启动失联看门狗（运行中周期性确认后端仍在跑，崩了就收敛）
    startLivenessWatch();

    currentWS.onEvent((msg: WSMessage) => {
      // #275：服务端 done/error 是会话级事件、不带 messageId，无法按 id 过滤；
      // 改用代次隔离——旧 WS 的迟到事件（含 done）在此被丢弃，不触碰新轮状态。
      if (myEpoch !== wsEpoch) return;
      recordSegments(msg, assistantId);
      // #243：实时增量落库，避免错过终态导致整轮执行流丢失
      if (ACTIVITY_FLUSH_TYPES.has(msg.type)) scheduleActivityFlush(sessionId, assistantId);
      switch (msg.type) {
        case "connected":
          // WebSocket ready - no action needed, wsReady promise resolves
          sharedReconnecting.value = false;
          sharedReconnectAttempt.value = 0;
          break;
        case "queue_state":
          // §3.1：服务端队列状态广播（策略/深度）。正常流程前端预缓冲，后端队列多为空，仅作安全网可见性。
          if (msg.queuePolicy) queueStore.setServerPolicy(sessionId, msg.queuePolicy);
          queueStore.setServerDepth(sessionId, msg.queueDepth ?? 0);
          break;
        case "reconnecting":
          // #113 自动重连中：提示用户等待，不重置运行态（Agent 仍在服务端执行）
          sharedReconnecting.value = true;
          sharedReconnectAttempt.value = (msg.attempt as number) || 0;
          break;
        case "inject_ack":
          // #24 实时注入回执：ok=false 表示 agent 已结束，补充未送达 → 转入发送队列避免丢失
          if (msg.ok === false && msg.content) {
            const sid = sessionStore.activeSessionId;
            if (sid) {
              queueStore.enqueue(sid, msg.content);
              ElMessage.warning("Agent 已结束，补充已转入发送队列");
            }
          }
          break;
        case "progress":
          // 问题1/§4.1：规划阶段进度占位（分析需求/规划步骤）。
          // 仅写入共享规划状态，由对话区内联「规划指示器」渲染（见 ChatPanelV3）；
          // 不再写入永久 system 消息——否则对话结束后「正在分析需求」会残留（用户反馈的 bug）。
          if (msg.message) {
            sharedPlanningStatus.value = msg.message;
          }
          break;
        case "heartbeat":
          // 问题1/§4.1：规划期心跳。不刷消息（避免每 5s 刷屏），仅更新共享规划状态供空 streaming 占位显示「仍在思考」。
          sharedPlanningStatus.value = sharedPlanningStatus.value || "⏳ 正在思考…";
          break;
        case "context_hint":
          // P2-7 / P1-4 上下文提示：累积召回轮次与话题
          if (msg.hint) {
            sharedContextUsage.value.retrievedTurns = msg.hint.turnCount || 0;
            if (msg.hint.topics?.length) {
              const merged = [...sharedContextUsage.value.topics];
              for (const t of msg.hint.topics) {
                if (!merged.includes(t)) merged.push(t);
              }
              sharedContextUsage.value.topics = merged.slice(0, 8);
            }
          }
          break;
        case "context_usage":
          // P2-7 上下文用量统计：按来源拆分的 token 估算
          if (msg.usage) {
            sharedContextUsage.value = { ...sharedContextUsage.value, ...msg.usage };
          }
          break;
        case "plan_resplit":
          // #113 计划动态调整：合并新步骤到任务面板，不清空已完成步骤
          if (msg.steps && msg.steps.length > 0) {
            taskStore.mergePlanSteps(msg.steps.map((s: any) => ({
              id: s.id,
              title: s.title,
              description: s.description,
              status: s.status || "pending",
              safety: s.safety,
              complexity: s.complexity,
              dependencies: s.dependencies,
              parentStepId: s.parentStepId ?? null,
              depth: s.depth ?? 0,
              path: s.path ?? "",
            })));
            chatStore.addMessage({
              role: "system",
              content: `🔁 计划已动态调整（${msg.steps.length} 步）：${msg.reason || "根据实际执行情况重新分解"}`,
            });
          }
          break;
        case "thinking":
          // §H2：chat 期实时推理流 → 累积进对话气泡；plan/step 期推理 → 累积进右栏任务面板（G1）
          if (msg.phase === "chat") {
            if (msg.content) chatStore.appendThinking(assistantId, msg.content);
          } else {
            taskStore.setThinking(msg.phase || "step", msg.content || "", msg.stepId);
          }
          break;
        case "text":
          // 问题1/§4.1：第一个真实文本 chunk 到达，清掉规划占位状态（对话区已有正文，不再需要「思考线」）
          sharedPlanningStatus.value = "";
          // P2-5：SUMMARY 标记之后的文本属「本轮总结」，由 TaskSummaryCard 单独呈现，对话气泡内不再内联重复（与 recordSegments 一致）。
          {
            const rawText = msg.content || "";
            const SUMMARY_MARK = "\u2063SUMMARY\u2063";
            const sIdx = rawText.indexOf(SUMMARY_MARK);
            const textBody = sIdx >= 0 ? rawText.slice(0, sIdx) : rawText;
            // 过滤后端自动重试的提示文本（如「[重试 N/M，等待 Xs...]」），
            // 这类噪声不应刷到对话区；右栏任务面板仍保留步骤级重试详情。
            if (!isRetryNoise(textBody)) {
              chatStore.appendContent(assistantId, textBody);
              if (textBody) {
                timelineStore.appendAssistantText(assistantId, textBody);
              }
            }
          }
          break;
        case "tool_start":
          {
            const tcId = msg.toolCallId || crypto.randomUUID();
            const needsApproval = msg.requiresApproval || false;
            const tName = msg.toolName || "未知工具";
            activeToolName.value = tName;
            activeToolStatus.value = needsApproval ? "awaiting_approval" : "running";
            chatStore.addActiveToolCall({
              id: tcId,
              name: tName,
              params: msg.params,
              riskLevel: msg.riskLevel || "safe",
              requiresApproval: needsApproval,
              status: needsApproval ? "awaiting_approval" : "running",
            });
            const stepId = msg.stepId || timelineStore.getRunningStepId();
            if (stepId) {
              timelineStore.startToolCall(stepId, tcId, tName, msg.params);
            }
            // §H2：把工具调用写进助手消息本体，对话气泡内联展示（替代 3s 消失的死路径）
            chatStore.addMessageToolCall(assistantId, {
              id: tcId,
              name: tName,
              args: JSON.stringify(msg.params ?? {}),
            });
          }
          break;
        case "tool_end":
          if (msg.toolCallId) {
            const result = msg.result as ToolResult;
            const success = result?.success === false ? false : true;
            chatStore.updateActiveToolCall(msg.toolCallId, {
              status: success ? "success" : "error",
              result: msg.result,
            });
            timelineStore.finishToolCall(msg.toolCallId, {
              success,
              output: typeof result?.output === "string"
                ? result.output
                : typeof result === "string"
                  ? result
                  : JSON.stringify(result),
              error: typeof result?.error === "string" ? result.error : undefined,
            });
            setTimeout(() => chatStore.removeActiveToolCall(msg.toolCallId!), 3000);
          }
          {
            const result = msg.result as ToolResult;
            const success = result?.success !== false;
            const output = typeof result?.output === "string"
              ? result.output
              : typeof result === "string"
                ? result
                : JSON.stringify(result);
            const errorText = typeof result?.error === "string" ? result.error : undefined;
            chatStore.addToolResult(assistantId, msg.toolName || "", {
              success,
              output: success ? output : undefined,
              error: success ? undefined : (errorText || output),
            }, msg.stepId ? {
              stepId: msg.stepId,
              stepTitle: msg.stepDescription,
              stepIndex: msg.stepIndex,
              toolCallId: msg.toolCallId,
            } : { toolCallId: msg.toolCallId });
          }
          break;
        case "error":
          {
            const friendlyMsg = friendlyErrorMessage(msg.message || msg.content || "未知错误");
            error.value = friendlyMsg;
            finalizeRunTerminal(sessionId, assistantId, "error", {
              systemMessage: friendlyMsg,
              closeWS: !taskStore.plan?.planId,
            });
          }
          break;
        case "task_plan":
          if (msg.steps && msg.steps.length > 0) {
            // 类型化接收（TaskPlanStep，§4.1.1），消灭 as any
            taskStore.setPlan(msg.planId || "");
            taskStore.setPlanSteps(msg.steps);
            // 时间线保留轻量步骤索引（id/index/title/status）
            timelineStore.ensurePlanSteps(msg.planId || "", msg.steps.map((s) => ({
              id: s.id,
              index: s.index,
              title: s.title,
              status: s.status || "pending",
            })));
          }
          break;
        case "plan_preview":
          // #167：规划期逐条长出的步骤预览 —— 计划 JSON 需数分钟才能生成完，
          // 旧实现在此期间任务面板只能空着；预览到达即渲染，task_plan 到货后自动替换为权威清单。
          if (Array.isArray(msg.planPreview)) taskStore.setPlanPreview(msg.planPreview);
          break;
        case "confirm_required":
          // P2-3：遗留的单步授权确认卡（HITL 之前的第一代 confirm_required 路径），弹出确认卡交由 confirmResponse 回传。
          if (msg.confirmId) {
            chatStore.setPendingConfirmation({
              confirmId: msg.confirmId,
              message: msg.message || "需要你的确认",
              toolName: msg.toolName,
              riskLevel: msg.riskLevel,
            });
            activeToolStatus.value = "awaiting_approval";
          }
          break;
        case "interrupt":
          // HITL 统一中断-恢复（§4.6）：存入 store 由 InterruptCard 渲染，用户操作后回传 interrupt_result
          if (msg.interruptId) {
            taskStore.setInterrupt({
              interruptId: msg.interruptId,
              stepId: msg.stepId,
              planId: msg.planId,
              kind: msg.kind || "confirm",
              title: msg.title || "需要你的确认",
              message: msg.message,
              options: msg.options,
              allowCustom: msg.allowCustom,
              mask: msg.mask,
              placeholder: msg.placeholder,
              impact: msg.impact,
              riskLevel: (msg.riskLevel as "safe" | "risky" | "dangerous" | undefined) || undefined,
              // #61：结构化工具名 / 脱敏入参 / 关键命令摘要——授权卡据此展示「具体要执行什么」
              toolName: msg.toolName,
              params: (msg.params as Record<string, unknown> | undefined) || undefined,
              commandPreview: msg.commandPreview,
              // #61 步骤级授权：无具体工具时下发步骤描述，供授权卡结构化展示
              stepPreview: msg.stepPreview,
              // §4.8.2：core 按权限档位裁决本次是否可「记住」，前端据此显隐勾选框
              allowRemember: msg.allowRemember,
              // #111：批量问卷字段必须透传 store——此前漏拷导致 InterruptCard 拿不到 questions，
              // 卡片渲染「N 项」标题但问题列表为空、分页恒 1/1（「决策信息空白」的直接根因）。
              questions: (msg.questions as any) || undefined,
              total: (msg.total as number) || undefined,
            });
            activeToolStatus.value = "awaiting_approval";
            // #1209-7：授权/提问需要人工介入时发系统通知（此前只有终态成功/失败才会弹）。
            void notificationsStore.recordApprovalRequest({
              interruptId: msg.interruptId,
              sessionId: sessionStore.activeSessionId || "",
              title: msg.kind === "batch" ? "Agent 需要你回答问题" : "Agent 等待授权",
              body: String(msg.title || msg.message || msg.toolName || "请查看墨坊中的授权卡片").slice(0, 140),
            });
            // #47：批量问卷（kind=batch）在本轮执行流内落「向用户提问」段，回答后回显（非末尾卡片）
            if (msg.kind === "batch" && Array.isArray(msg.questions)) {
              activityStore.pushAsk(assistantId, {
                id: msg.interruptId,
                kind: "ask",
                status: "asked",
                questions: msg.questions,
                ts: new Date().toISOString(),
              });
            }
          }
          break;
        case "interrupt_closed":
          // #57：超时/断线自动拒绝广播——关闭仍挂着的授权/提问卡，清 awaiting_approval
          if (msg.interruptId && taskStore.pendingInterrupt?.interruptId === msg.interruptId) {
            taskStore.clearInterrupt();
          }
          if (activeToolStatus.value === "awaiting_approval") {
            activeToolStatus.value = "";
          }
          break;
        case "ask_resolved":
          // #47：批量问卷已解决，把结构化问答写入内联执行流的「向用户提问」段（回答回显）
          if (msg.interruptId && Array.isArray(msg.items)) {
            activityStore.updateAsk(assistantId, msg.interruptId, {
              status: "answered",
              answers: msg.items.map((i) => ({
                qid: i.qid,
                kind: i.kind,
                answerText: i.answerText,
                supplement: i.supplement,
              })),
            });
          }
          break;
        case "task_plan_confirm":
          taskStore.setPlanConfirming(true, {
            stepsCount: msg.stepsCount || 0,
            pendingCount: msg.pendingCount || 0,
            pendingSteps: msg.pendingSteps || [],
          });
          // 缓解“一步卡三步”误判：确认框在右侧面板，聊天区给出引导提示
          chatStore.addMessage({
            role: "system",
            content: `⚠️ 已生成执行计划（共 ${msg.stepsCount || 0} 步，${msg.pendingCount || 0} 步需确认），请在右侧「任务」面板点击确认或取消，Agent 正在等待您的确认。`,
          });
          break;
        case "task_step":
          if (msg.stepId) {
            // §4.1 多任务修复：登记本条任务响应的脏气泡 id（首个步骤事件即登记，幂等），
            // 供 ChatPanelV3 按 id 精确隐藏，避免多任务连续会话时误藏旧任务、漏显新任务原始文本。
            taskStore.markTaskMessage(assistantId);
            taskStore.updateStep(msg.stepId, msg.status || "running", msg.detail, msg.result as string);
            timelineStore.updateStep(msg.stepId, {
              status: (msg.status as TimelineStepItem["status"]) || "running",
              finalSummary: typeof msg.result === "string" ? msg.result : undefined,
              expanded: msg.status === "running",
            });

            if (msg.status === "running") {
              // 步骤首次开始(running 且无重试噪声)才向对话区注入步骤头；
              // 重试触发的 running 事件(detail 为「第 N 次重试…」)只刷新右栏，避免步骤头与错误被重复刷屏。
              if (!isRetryNoise(msg.detail || "")) {
                const step = taskStore.steps.find((s) => s.id === msg.stepId);
                const stepTitle = step?.title || `步骤 ${(msg.stepIndex || 0) + 1}`;
                timelineStore.revealStep(msg.stepId, true);
                chatStore.appendContent(assistantId, `\n${"\u2063STEP\u2063"}:id:${msg.stepId}:title:${stepTitle.replace(/\u2063/g, "")}${"\u2063"}\n`);
                // 重试过程的多行错误文案属于噪声，仅写入右栏步骤详情，不刷到对话区
                if (msg.detail && !isRetryNoise(msg.detail)) {
                  timelineStore.appendStepText(msg.stepId, `${msg.detail}\n\n`);
                  chatStore.appendContent(assistantId, `${msg.detail}\n\n`);
                }
              } else {
                // 重试中：仅让右栏感知该步骤处于重试态(步骤 detail 已由 updateStep 写入)
                timelineStore.revealStep(msg.stepId, true);
              }
            } else if (msg.status === "completed") {
              timelineStore.revealStep(msg.stepId, false);
              if (msg.detail) {
                timelineStore.appendStepText(msg.stepId, `${msg.detail}\n\n`);
                chatStore.appendContent(assistantId, `${msg.detail}\n\n`);
              }
            } else if (msg.status === "failed") {
              const step = taskStore.steps.find((s) => s.id === msg.stepId);
              const stepTitle = step?.title || `步骤 ${(msg.stepIndex || 0) + 1}`;
              // 取首行作为失败原因（剥离「步骤失败: 」前缀），人话化后只给对话区一条简洁提示，
              // 不再把「已尝试 N 次同方式重试 + M 次替代方式」等多行错误重复刷给用户；
              // 完整的失败原因会由随后的 task_pause 事件在对话区一次性清晰告知。
              const rawDetail = msg.detail || "未知错误";
              const reasonLine = rawDetail.split("\n")[0].replace(/^步骤失败:\s*/, "");
              timelineStore.revealStep(msg.stepId, true);
              timelineStore.appendStepText(msg.stepId, `${rawDetail}\n\n`);
              chatStore.appendContent(assistantId, `⚠️ 步骤「${stepTitle}」执行失败：${friendlyErrorMessage(reasonLine)}\n\n`);
            }
          }
          break;
        case "task_pause":
          {
            error.value = null;
            taskStore.setPause(msg.reason || "step_failed", msg.message || "");
            const pauseReason = msg.message || "任务执行已暂停";
            const isHitlTimeout =
              pauseReason.includes("等待响应超时") || (msg as any).reason === "user_declined";
            finalizeRunTerminal(sessionId, assistantId, "pause", {
              notify: false,
              systemMessage: isHitlTimeout
                ? "⚠️ 任务暂停：等待你的授权/响应超时，已按拒绝处理并跳过后续步骤。重新发送消息即可继续。"
                : `⚠️ 任务暂停：${friendlyErrorMessage(pauseReason)}`,
            });
          }
          break;
        case "task_done":
          // G4 结构化总结：仅当为结构化 TaskSummary 对象时存入 store（字符串兼容旧端，仅聊天区 SUMMARY 文本生效）
          if (msg.summary && typeof msg.summary !== "string") {
            taskStore.setSummary(msg.summary);
            // Issue C：写入逐轮容器（按本回合助手消息 id），供对话区该轮末尾渲染。
            // 设计变更：与执行流正文 + round_summary 合并，取最详细者为 overview，避免被步骤式概览覆盖成「一句话」。
            const composed = composeFinalSummary(assistantId, msg.summary);
            // #75：纯问答轮 composed 为 null（无过程不产卡），跳过写入
            if (composed) {
              taskStore.setRoundSummary(assistantId, composed);
              // #25：本轮总结落库，刷新后回放（存合并后的报告，保证回放一致）
              saveRoundSummary(sessionId, assistantId, composed, { terminal: true });
            }
          }
          activityStore.finalizeStream(assistantId, "done", sessionId);
          taskStore.setDone();
          chatStore.updateMessage(assistantId, { streaming: false });
          timelineStore.setMessageStreaming(assistantId, false);
          chatStore.setStreaming(false);
          stopElapsedTimer();
          activeToolName.value = "";
          activeToolStatus.value = "";
          chatStore.setPendingConfirmation(null);
          // 【#55 时序修复】复杂任务（executePlan）的 task_done 由 core 在**轮末总结（round_summary，
          // 最长 8s）之前**发出，随后 server 会在总结完成后补发 done。此处**不得**把 isRunning 置
          // false、也不得提前关 WS：否则 watch(isRunning) 会在总结生成期间就排空队列（用户反馈
          // 「总结没结束队列里的消息就全发出去了」），且 round_summary 完成体会发到已关闭的旧连接
          // 上丢失（总结卡骨架永驻「生成中」）。统一由随后的 done 收尾：isRunning=false → watch
          // 驱动队列排空（那时总结已完成、WS 仍开着）。
          if (msg.status === "cancelled") {
            // 隐藏问题 2：仅清掉「本回合」的逐轮汇总，不波及其他轮次（clear() 已不再动 roundSummaries）
            taskStore.clearRoundSummary(assistantId);
            taskStore.clear();
            // 取消无轮末总结等待，立即收尾；不关 WS（用户可继续对话），通知交给随后的 done(cancelled)
            finalizeRunTerminal(sessionId, assistantId, "done", {
              cancelled: true,
              closeWS: false,
              notify: false,
              refreshProject: true,
            });
          } else {
            // #55 兜底：server 端异常始终不发 done 时强制收尾，避免 isRunning 卡 true 阻塞队列与输入
            armTaskDoneFallback(sessionId, assistantId);
          }
          projectStore.loadFileTree();
          // §18.7 N2：任务结束后刷新「变更记录」面板
          projectStore.bumpChangesVersion();
          break;
        case "task_simple":
          // P2-1 简单任务信号：无 Plan，标记已完成态，让 TaskPanel 展示「简单任务·已完成」卡片
          taskStore.setSimpleTaskDone(true);
          activityStore.finalizeStream(assistantId, "done", sessionId);
          chatStore.updateMessage(assistantId, { streaming: false });
          timelineStore.setMessageStreaming(assistantId, false);
          chatStore.setStreaming(false);
          activeToolName.value = "";
          activeToolStatus.value = "";
          // #24 修复：简单任务无 task_done，task_simple 之后到 done 之间仍有收尾窗口（本轮总结/落库）。
          // 若 done 因 WS 断连/后端崩溃迟到或丢失，isRunning 会卡 true 阻塞队列与输入。与 task_done 同理挂兜底定时器：
          // 超时（TASK_DONE_FALLBACK_MS）后若 done 仍未到，强制置 isRunning=false（done 一到即被清除）。
          armTaskDoneFallback(sessionId, assistantId);
          // 【重要｜本轮对话总结时序修复】task_simple 由后端在**轮末总结生成之前**发出，
          // 随后还有一次最长 8s 的大模型 summarizeRound 调用 + round_summary 事件，最后才是 done。
          // 故此处**不得**把 isRunning 置 false：否则总结生成期间前端误判「空闲」，用户在总结阶段
          // 发的消息会绕过 `sendMessage` 的 isRunning 入队守卫、直接另起新一轮（用户反馈的
          // 「总结时发的消息没进队列」），且迟到到达的 round_summary 卡会挂到上一轮助手消息上、
          // 渲染在下一轮气泡**上方**（用户反馈的「回复展示在本轮总结上方」）。
          // 统一由随后的 done 事件收尾并置 isRunning=false（那时总结卡已就位，队列才继续排空）。
          break;
        case "file_changed":
          projectStore.loadFileTree();
          // §18.7 N2：通知「变更记录」面板同步刷新 git 状态（原先只刷左列文件树，变更记录不更新）
          projectStore.bumpChangesVersion();
          if (msg.path) {
            projectStore.loadFileContent(msg.path);
          }
          // §6.3/§6.10:累积文件改动供 Inline Diff 逐条 accept/reject
          if (msg.path && msg.diff != null) {
            taskStore.addFileDiff({
              path: msg.path,
              operation: msg.operation || 'modify',
              oldContent: msg.oldContent || '',
              newContent: msg.newContent || '',
              diff: msg.diff,
              additions: msg.additions || 0,
              deletions: msg.deletions || 0,
            });
          }
          break;
        case "cost_update":
          // §10.7 成本透明:累积成本标签（#58:tokensSource 标注 token 口径）
          taskStore.setCost({
            inputTokens: msg.inputTokens || 0,
            outputTokens: msg.outputTokens || 0,
            estimatedCostUsd: msg.estimatedCostUsd || 0,
            tokensSource: msg.tokensSource,
          });
          break;
        case "stuck_warning":
          // §10.7 停滞告警
          taskStore.setStuckWarning(msg.message || "任务可能卡死");
          break;
        case "server_log":
          // P0 实时日志流：后端运行时日志转发到 LogPanel
          pushServerLog(msg.level || "info", msg.message || "", msg.timestamp);
          break;
        case "trace":
          // 能力 B：Agent 循环轨迹转发到 TracePanel（落库已由后端 agent-service 完成）
          if (msg.entry) pushTrace(msg.entry);
          break;
        case "round_summary_delta":
          // #105：轮末总结流式增量（overview 片段），打字机式追加到对应逐轮汇总卡
          if (msg.messageId) taskStore.appendRoundSummaryDelta(msg.messageId, msg.delta || "");
          break;
        case "round_summary":
          // 问题1：轮末大模型生成的本轮对话结构化总结，写入逐轮容器（覆盖 done 的本地兜底）
          if (msg.messageId) {
            if (msg.pending) {
              // #41-问题1：服务端在开始调用 LLM 生成总结前先发 pending，前端立即渲染骨架占位，
              // 避免「执行流结束时什么都没有、几秒后总结卡凭空蹦出一整块」。
              taskStore.setRoundSummary(msg.messageId, buildPendingSummary());
            } else if (msg.summary) {
              // 与执行流正文合并，取最详细者为 overview（大模型 round_summary 为准，task_done 步骤式作补充）
              const composed = composeFinalSummary(msg.messageId, msg.summary as TaskSummary);
              if (composed) {
                taskStore.setRoundSummary(msg.messageId, composed);
                // #25：本轮总结落库，刷新后回放
                saveRoundSummary(sessionId, msg.messageId, composed, { terminal: true });
              } else {
                // #19 修复：纯问答轮 composed 为 null（无过程不产卡）→ 清除可能残留的 pending 骨架占位，
                // 否则「生成中」骨架会永远挂在对话区（round_summary pending 占位永不清除）。
                taskStore.clearRoundSummary(msg.messageId);
              }
            }
          }
          break;
        case "trust_list":
          // 信任管理面板数据回传（§4.8.2）
          sharedTrustGrants.value = Array.isArray(msg.grants) ? msg.grants : [];
          break;
        case "done":
          persistDoneRoundSummary(sessionId, assistantId);
          finalizeRunTerminal(sessionId, assistantId, "done", {
            cancelled: !!msg.cancelled,
            systemMessage: msg.cancelled ? "⚠️ 任务已被用户取消。" : undefined,
            refreshProject: true,
          });
          break;
        case "close":
          // #95：WebSocket 意外关闭兜底收敛。
          // 原逻辑用 `if (isRunning.value)` 守卫，当运行态因 readonly/状态错位而失准时漏收敛，
          // 导致「Agent 正在思考…」永久旋转。改为按「是否存在在途助手消息」判定，连接既断即无条件收敛。
          sharedReconnecting.value = false;
          sharedReconnectAttempt.value = 0;
          if (currentStreamingAssistantId) {
            convergeDeadRun(sessionId, "⚠️ 与后台的连接已断开，当前任务已结束（未收到完成信号）。");
          }
          break;
        default:
          break;
      }
    });

    try {
      // 等待 WebSocket 连接就绪后再发送 HTTP 请求，确保 task_plan 等事件不丢失。
      // 加 15s 超时，避免握手卡住导致 isRunning 永久为 true（死锁）。
      await withTimeout(currentWS.whenReady(), 15000, "WebSocket 连接");

      const res = await fetch("/api/chat/send", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...getAuthHeaders() },
        body: JSON.stringify({
          sessionId,
          assistantId,
          message: messageContent,
          attachments: uploadMetas.length ? uploadMetas : undefined,
          config: {
            providerId: provider.id,
            // #99：apiKey 不再由前端下发（前端只持有脱敏掩码/空），统一由服务端按 providerId 解析真实密钥
            apiKey: "",
            model: provider.model,
            baseURL: provider.baseURL,
            // 思考强度：按当前模型声明的档位校验后下发（未声明/档位失效 = 不发参数）
            reasoningEffort: (settingsStore.activeModelReasoningEfforts || []).includes(settingsStore.settings.reasoningEffort || "")
              ? settingsStore.settings.reasoningEffort
              : undefined,
            maxTurns: settingsStore.settings.maxTurns,
            // #187：轮末总结输出预算（token），设置页可调
            summaryMaxTokens: settingsStore.settings.summaryMaxTokens,
            toolTimeout: settingsStore.settings.toolTimeout,
            // #1210：请求体轨迹预览上限随每条消息下发，改设置后重建实例生效
            traceBodyPreviewMaxChars: settingsStore.settings.traceBodyPreviewMaxChars,
            // #163：授权等待时长与超时处理方式随每条消息下发（0=永不超时）
            interruptTimeoutMs: settingsStore.settings.interruptTimeoutMs,
            interruptTimeoutAction: settingsStore.settings.interruptTimeoutAction,
            // Q2 修复：裁剪/压缩预算改为按当前模型有效窗口推导（contextBudget），
            // 不再用全局写死的 maxContextTokens，避免「显示 128k 但实际 8k 就裁剪」的脱节。
            maxContextTokens: settingsStore.contextBudget,
            projectPath: projectStore.rootPath || "",
            execution: settingsStore.settings.execution,
            // §4.8 权限策略：档位 + 监督粒度 + 各命令细项覆盖必须随每条消息下发，
            // 后端 agent 按目录常驻复用，靠这三个字段热更新门禁策略
            permissionPreset: settingsStore.settings.permissionPreset,
            supervision: settingsStore.settings.supervision,
            toolPermissions: settingsStore.settings.toolPermissions,
          },
        }),
      });

      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error || "请求失败");
      }
    } catch (err) {
      chatStore.updateMessage(assistantId, {
        content: `请求失败: ${err instanceof Error ? err.message : String(err)}`,
        streaming: false,
      });
      chatStore.setStreaming(false);
      isRunning.value = false;
      stopElapsedTimer();
      currentWS?.close();
      currentWS = null;
    }
  }

  /**
   * 通知后端终止指定会话的任务。#246（扫描 P0-3/P0-6）抽出为独立函数：
   * 此前 cancelSession 的 fetch 不检查 res.ok + catch{} 吞错，失败后后端仍在 wait 模式
   * 永久挂起，前端却显示「就绪」——这是「小原因导致整体不可用」的典型。
   * @returns 后端是否确认收到取消；失败时调用方必须保留运行态并提示用户。
   */
  async function notifyBackendCancel(targetSessionId?: string): Promise<boolean> {
    if (!targetSessionId) return false;
    try {
      const res = await fetch("/api/chat/cancel", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...getAuthHeaders() },
        body: JSON.stringify({ sessionId: targetSessionId }),
      });
      if (!res.ok) {
        console.warn(`[useAgent] 后端取消请求被拒 HTTP ${res.status} session=${targetSessionId}`);
        return false;
      }
      return true;
    } catch (err) {
      console.warn(`[useAgent] 后端取消请求失败 session=${targetSessionId}`, err);
      return false;
    }
  }

  /** 取消指定（或当前）会话的任务：通知后端并关闭 WS，重置运行态 */
  async function cancelSession(sessionId?: string) {
    // P1-2：取消时清理遗留的 task_done 兜底定时器
    clearTaskDoneFallback();
    const targetSessionId = sessionId || sessionStore.activeSessionId || undefined;
    // #261（二次审查 P2-5）：无 sessionId（切会话/会话被清的时序缝隙）时，没有可通知的后端任务，
    // 不能误报「取消请求未能送达」后放弃清理——否则 WS 与 isRunning 全保留、界面卡死。
    // 直接走本地清理出口（跳过后端通知，仍复位全部本地态）。
    if (!targetSessionId) {
      console.warn("[useAgent] cancelSession 无 sessionId，仅执行本地清理");
      const orphanAid = currentStreamingAssistantId;
      if (orphanAid) activityStore.finalizeStream(orphanAid, "done", undefined);
      if (currentWS) { currentWS.sendCancel(); currentWS.close(); currentWS = null; }
      error.value = null;
      isRunning.value = false;
      stopElapsedTimer();
      activeToolName.value = "";
      activeToolStatus.value = "";
      timelineStore.setMessageStreaming(orphanAid || "", false);
      chatStore.setStreaming(false);
      chatStore.setPendingConfirmation(null);
      currentStreamingAssistantId = null;
      return;
    }
    const backendOk = await notifyBackendCancel(targetSessionId);
    if (!backendOk) {
      // #246（扫描 P0-3）：后端没确认取消就绝不能假装已取消——否则 HITL wait 会永久挂起、
      // 后续消息被服务端在途守卫排队永不执行。保留运行态并提示用户重试。
      error.value = "取消请求未能送达后台，任务可能仍在执行。请点击「停止任务」重试，或等待其自然结束。";
      ElMessage.warning(error.value);
      return;
    }
    // #261（二次审查 P2-1）：成功取消也走执行流终态收敛 + 取消通知，与 task_done(cancelled) 口径一致。
    // 此前取消路径直接清 id、不 finalizeStream，最后 ≤5s 的增量段丢失且「任务已取消」不进通知历史。
    const cancelledAid = currentStreamingAssistantId;
    if (cancelledAid) {
      activityStore.finalizeStream(cancelledAid, "done", targetSessionId);
      void notificationsStore.recordRunResult({
        runKey: cancelledAid, sessionId: targetSessionId, level: "warn",
        title: "任务已取消", body: "本轮任务被用户取消。",
      });
    }
    if (currentWS) {
      currentWS.sendCancel();
      currentWS.close();
      currentWS = null;
    }
    error.value = null;
    isRunning.value = false;
    stopElapsedTimer();
    activeToolName.value = "";
    activeToolStatus.value = "";
    timelineStore.setMessageStreaming(cancelledAid || "", false);
    chatStore.setStreaming(false);
    chatStore.setPendingConfirmation(null);
    // #246：后端已取消，彻底清除在途助手 id，避免紧接着的 close 事件触发假收敛
    // （chat.ts 现已对主动关闭不发 close，这里双保险）
    currentStreamingAssistantId = null;
  }

  /** 取消当前正在进行的请求（等价于 cancelSession 无参调用） */
  /**
   * #219 队列排空：取「可发送」项（跳过失败项）并发送。
   * 成功按 id 精确移除刚发出的那一条 —— peekSendable 可能跳过失败项，
   * 若仍用 dequeue() 取队首会误删失败项，属于「修一个 bug 引出新 bug」。
   * 失败则显式标记原因，后续消息仍可继续发送，不会被队首失败项卡死。
   */
  function drainNext() {
    const sid = sessionStore.activeSessionId;
    if (!sid || isRunning.value) return;
    queueStore.load(sid);
    const item = queueStore.peekSendable(sid);
    if (!item) return;
    void sendMessage(item.content, item.images as ChatInputImage[] | undefined, item.extra)
      .then(() => {
        queueStore.remove(sid, item.id);
      })
      .catch((e: unknown) => {
        const reason = e instanceof Error ? e.message : String(e);
        error.value = `队列消息发送失败：${reason}`;
        queueStore.markFailed(sid, item.id, reason);
      });
  }

  /** #219：用户点「重试」→ 精确重发「这一条」，而不是让 drainNext 按优先级另挑一条。 */
  function retryQueueItem(id: string) {
    const sid = sessionStore.activeSessionId;
    if (!sid) return;
    const item = queueStore.items(sid).find((q) => q.id === id);
    if (!item) return;
    queueStore.resetFailed(sid, id);
    error.value = "";
    if (isRunning.value) return; // 运行中先回到队列，本轮结束由 drainNext 补发
    void sendMessage(item.content, item.images as ChatInputImage[] | undefined, item.extra)
      .then(() => { queueStore.remove(sid, id); })
      .catch((e: unknown) => {
        const reason = e instanceof Error ? e.message : String(e);
        error.value = `队列消息发送失败：${reason}`;
        queueStore.markFailed(sid, id, reason);
      });
  }

  /** #24 输入卡「指定发送」：空闲直接发；运行中则经 WS 实时注入（场景1 补充/纠错） */
  async function sendNowContent(content: string, images?: { dataUrl: string }[], extra?: string) {
    const sid = sessionStore.activeSessionId;
    if (!sid) {
      ElMessage.warning("请先选择工作目录再发送");
      return;
    }
    if (!isRunning.value) {
      await sendMessage(content, images as ChatInputImage[] | undefined, extra);
      return;
    }
    // 运行中「指定发送」= 实时注入（#24 Tier B）：推给运行中 core AgentLoop，下一轮并入上下文重新推理。
    // 本地乐观渲染用户气泡提供即时反馈；连接不可用时降级入队（恢复后优先发）。
    const imgs = images?.map((img) => ({ dataUrl: img.dataUrl }));
    const outgoing = extra && extra.trim() ? `${content}\n\n${extra.trim()}` : content;
    const sent = currentWS?.sendRaw({ type: "inject", content: outgoing }) ?? false;
    if (!sent) {
      queueStore.enqueue(sid, content, imgs, { priority: true, extra });
      ElMessage.warning("连接未就绪，已放入发送队列（恢复后优先发送）");
      return;
    }
    // #1210：不再往对话区加独立用户气泡——那样补充问题会固定挂在最下方，上一轮结束后还杵在那。
    // 补充内容由服务端 injection 事件在执行流里落「中途补充」节点，跟随当前 assistant 消息滚动（对标 WorkBuddy）。
    ElMessage.success("已实时补充给正在执行的 Agent");
  }

  /** #24 队列面板某条的「立即发送」：空闲直接发该条；运行中则移出队列并实时注入 */
  function sendNow(itemId: string) {
    const sid = sessionStore.activeSessionId;
    if (!sid) return;
    queueStore.load(sid);
    const item = queueStore.take(sid, itemId);
    if (!item) return;
    if (!isRunning.value) {
      // #232 审核修正：原实现漏传 item.extra → 排队期间挂载的附件 / 技能在这条消息上被**静默丢弃**。
      void sendMessage(item.content, item.images as ChatInputImage[] | undefined, item.extra);
      return;
    }
    // 运行中「指定发送」= 实时注入：移出队列后推给运行中 core，下一轮并入上下文重新推理。
    // #232 审核修正：注入内容也要带上 extra，否则附件 / 技能在这条消息上丢失。
    const outgoing = item.extra?.trim() ? `${item.content}\n\n${item.extra.trim()}` : item.content;
    const sent = currentWS?.sendRaw({ type: "inject", content: outgoing }) ?? false;
    if (!sent) {
      queueStore.enqueue(sid, item.content, item.images, { priority: true, extra: item.extra });
      ElMessage.warning("连接未就绪，已放回发送队列");
      return;
    }
    // #1210：同 sendNow——不往对话区加独立气泡，补充内容由执行流「中途补充」节点承载并跟随滚动。
    ElMessage.success("已实时补充给正在执行的 Agent");
  }

/**
 * 取消当前请求/任务：触发 Agent 中断并停止运行中的会话。
 */
  function cancelRequest() {
    sharedManualStop.value = true; // #24 抑制随后的队列自动排空
    void cancelSession();
  }

  /** 回应用户对危险工具的确认：发送结果并同步更新工具调用状态 */
  function confirmResponse(confirmId: string, approved: boolean) {
    currentWS?.sendRaw({ type: "confirm_result", confirmId, approved });
    const info = chatStore.pendingConfirmation;
    if (info?.toolName) {
      const matchingTool = chatStore.activeToolCalls.find(
        (t) => t.name === info.toolName && t.status === "awaiting_approval"
      );
      if (matchingTool) {
        if (approved) {
          chatStore.updateActiveToolCall(matchingTool.id, { status: "running" });
        } else {
          chatStore.updateActiveToolCall(matchingTool.id, { status: "error" });
        }
      }
    }
    activeToolStatus.value = approved ? "running" : "";
    chatStore.setPendingConfirmation(null);
  }

  /** 回应用户对整个计划的确认：发送结果，拒绝时清空任务 */
  function planConfirmResponse(approved: boolean) {
    currentWS?.sendRaw({ type: "plan_confirm_result", approved });
    taskStore.setPlanConfirming(false);
    if (!approved) {
      taskStore.clear();
    }
  }

  /**
   * 回应用户对一次中断的响应（HITL，§4.6）：通过 WS 发送 `interrupt_result` 回传后端，
   * 由 core `resolveInterrupt` 解锁 pending promise，并把响应转写为消息回流 LLM 重新推理。
   * 发送后清除本地 pending 中断态。
   */
  function submitInterrupt(resp: InterruptResponse) {
    if (!taskStore.pendingInterrupt) return;
    const id = taskStore.pendingInterrupt.interruptId;
    // m1：仅当 WS 确实发出响应后才清除本地中断卡。
    // 若连接不可用（sendRaw 返回 false），保留卡片并提示用户重试——
    // 否则会「响应静默丢弃 + 卡片消失」导致 core 仍在 awaitInterrupt 而永久挂起。
    const sent = currentWS?.sendRaw({ type: "interrupt_result", interruptId: id, result: resp }) ?? false;
    if (!sent) {
      error.value = "连接已断开，确认未能送达。请等待重连后重试。";
      return;
    }
    taskStore.clearInterrupt();
    activeToolStatus.value = "";
  }

  /** 拉取本会话「记住的授权」列表（§4.8.2 信任管理面板） */
  function fetchTrustGrants() {
    currentWS?.sendRaw({ type: "trust_list" });
  }

  /** 收回一条「记住的授权」（§4.8.2 信任管理面板），回传后由后端推送最新列表 */
  function revokeTrustGrant(toolName: string, riskClass: string) {
    currentWS?.sendRaw({ type: "trust_revoke", toolName, riskClass });
  }

  /** 清除当前全局错误提示 */
  function clearError() {
    error.value = null;
  }

  /**
   * 重新生成（V3 消息操作菜单）：以最近一次用户消息内容重新发起 Agent 请求。
   * 若当前正在运行或无历史用户消息则忽略。
   */
  /**
   * 重新生成：以给定内容（默认最近一条用户消息）重发，触发 Agent 重新回答。
   * 传入 content 时可针对「某一条具体用户提问」重新生成（问题：把重新生成放到用户问题下方，
   * 需能重发被点击的那条提问，而非永远只重发最后一条）。
   */
  async function regenerate(content?: string) {
    if (isRunning.value) return;
    const target = content ?? sharedLastUserMessages.get(sessionStore.activeSessionId || "") ?? "";
    if (!target) {
      error.value = "没有可重新生成的对话";
      return;
    }
    await sendMessage(target);
  }

  /** 清理 WebSocket 与运行态（切换会话前调用，避免事件串台） */
  function cleanupWS() {
    // #275：切会话/清理时递增代次，令旧 WS 残留事件 instantly 失效。
    wsEpoch++;
    if (currentWS) {
      currentWS.close();
      currentWS = null;
    }
    isRunning.value = false;
    sharedReconnecting.value = false;
    stopElapsedTimer();
    // #95：清理在途标记并停掉失联看门狗
    currentStreamingAssistantId = null;
    stopLivenessWatch();
    // P1-2：清理遗留的 task_done 兜底定时器
    clearTaskDoneFallback();
    activeToolName.value = "";
    activeToolStatus.value = "";
    chatStore.setStreaming(false);
    chatStore.setPendingConfirmation(null);
    // P2-9/P2-10：切会话/清理时清空跨会话泄漏的后台子任务卡片与无界集合
    sharedSubagentTasks.value = {};
    summaryStarted.clear();
  }

  /**
   * 外部（session store）按后端权威运行态快照设定「运行态」的接口。
   * 注意：isRunning 对外部暴露为 readonly，直接 `agent.isRunning.value = x` 在 Vue 的
   * readonly 代理下是 no-op（已实测验证），必须经由本函数修改底层原始 ref。
   */
  function setRunning(v: boolean) {
    isRunning.value = v;
  }

  /**
   * #上下文持久化：切会话时回放该会话最近一次「上下文占用快照」（/task-state 的 lastContextUsage）。
   * 传 null/undefined = 清空复位（防止上一会话的用量串显到下一会话）。
   * 字段口径与 sharedContextUsage / WS context_usage 事件完全一致。
   */
  function hydrateContextUsage(
    u?: {
      historyTokens: number;
      retrievedTokens: number;
      contextTokens: number;
      totalTokens: number;
      retrievedTurns: number;
      topics: string[];
      measured?: { promptTokens: number; completionTokens: number; cachedTokens?: number };
      calibration?: { factor: number; samples: number };
    } | null,
  ) {
    if (!u) {
      sharedContextUsage.value = {
        historyTokens: 0,
        retrievedTokens: 0,
        contextTokens: 0,
        totalTokens: 0,
        retrievedTurns: 0,
        topics: [],
      };
      return;
    }
    sharedContextUsage.value = {
      historyTokens: Number(u.historyTokens) || 0,
      retrievedTokens: Number(u.retrievedTokens) || 0,
      contextTokens: Number(u.contextTokens) || 0,
      totalTokens: Number(u.totalTokens) || 0,
      retrievedTurns: Number(u.retrievedTurns) || 0,
      topics: Array.isArray(u.topics) ? [...u.topics] : [],
      ...(u.measured ? { measured: u.measured } : {}),
      ...(u.calibration ? { calibration: u.calibration } : {}),
    };
  }

  /**
   * #95：后台连接已不可恢复（崩溃/重启/异常结束且重连耗尽），收敛在途助手消息与运行态，
   * 让 UI 从「Agent 正在思考…」永久旋转中恢复为「就绪 + 错误提示」，而非卡死。
   * 仅当存在在途助手消息（currentStreamingAssistantId）时才落系统消息，避免正常收尾误报。
   */
  function convergeDeadRun(sid: string, reason: string, opts?: { quiet?: boolean }) {
    stopLivenessWatch();
    sharedReconnecting.value = false;
    sharedReconnectAttempt.value = 0;
    const aid = currentStreamingAssistantId;
    if (aid) {
      // quiet 收敛 = 后端权威回报「已无在途运行」→ 任务正常结束、仅完成事件丢失，按 done 口径收尾
      activityStore.finalizeStream(aid, opts?.quiet ? "done" : "error", sid);
      chatStore.updateMessage(aid, { streaming: false });
      timelineStore.setMessageStreaming(aid, false);
    }
    chatStore.setStreaming(false);
    // #109：收敛时同步归位「任务拆分」面板并清规划占位——此前漏调，
    // 已结束回合仍显示「执行步骤 执行中 / Agent 正在思考…」（用户截图反馈）。
    taskStore.setDone();
    sharedPlanningStatus.value = "";
    isRunning.value = false;
    stopElapsedTimer();
    activeToolName.value = "";
    activeToolStatus.value = "";
    chatStore.setPendingConfirmation(null);
    // #246（扫描 P0-6）：真断连收敛时，前端单方面宣告结束会让后端 Agent 继续跑（耗 token、
    // 执行工具），若正挂在 HITL wait 更是永久占用实例——前后端状态机永久分叉。
    // 这里在关闭本地 WS 后异步通知后端 cancel（不 await，收敛保持同步；通知失败仅日志，
    // 后端自身有僵尸阈值/超时兜底）。quiet=后端权威回报已结束，无需再通知。
    if (!opts?.quiet && sid) {
      void notifyBackendCancel(sid).then((ok) => {
        if (!ok) console.warn(`[useAgent] 断连收敛未能通知后端取消 session=${sid}（后端有僵尸兜底，将持续观察）`);
      });
    }
    if (currentWS) { currentWS.close(); currentWS = null; }
    if (aid) {
      if (opts?.quiet) {
        // #截图修复：看门狗路径（后端明确 isRunning=false 且无挂起中断）= 任务已结束、done 事件丢失。
        // 静默收敛：不置 error（否则状态栏红「Agent 出错」+ 右侧通知「执行错误」全是误报）。
        // 中性提示仅限「真实运行中断」；resumeWS 冷启动宽限期内的收敛（快照滞后的假运行）完全无感。
        if (Date.now() > resumeGraceUntil) {
          chatStore.addMessage({ role: "system", content: "ℹ️ 后台任务已结束（未收到完成事件，已自动恢复界面状态）。" });
        }
      } else if (!error.value) {
        // 仅在确有在途运行且尚无错误提示时，补一条人话错误与系统消息，避免重复刷屏
        error.value = friendlyErrorMessage(reason);
        chatStore.addMessage({ role: "system", content: reason });
      }
    }
    // #220：失联收敛终态通知——quiet=后端权威已结束（按成功），非 quiet=真断连（按失败）。
    // 与上方系统消息同口径：冷启动宽限期内的 quiet 收敛是「快照滞后的假运行」，完全无感，不记录/不弹窗。
    if (aid && (!opts?.quiet || Date.now() > resumeGraceUntil)) {
      void notificationsStore.recordRunResult(
        opts?.quiet
          ? { runKey: aid, sessionId: sid, level: "success", title: "任务已结束", body: "后台任务已结束（完成事件丢失，已自动恢复界面状态）。" }
          : { runKey: aid, sessionId: sid, level: "error", title: "连接中断", body: reason },
      );
    }
    currentStreamingAssistantId = null;
  }

  /**
   * #95+#97：失联看门狗。运行中周期性询问后端权威运行态（/task-state 的 isRunning + hasPendingInterrupt）；
   * 仅当「后端确无在途运行（isRunning=false）且无挂起 HITL 中断（hasPendingInterrupt=false）」
   * 连续 2 次确认，才判定运行已死并收敛。
   * 要求连续命中是为规避「启动竞态（后端尚未置 running）」与「瞬断」造成的误收敛。
   * 关键：HITL 暂停/等待用户确认时 isRunning 仍可能因 hasPendingInterrupt 为 true 而为真，
   * 此处显式排除该态，绝不在「等待你确认」时误弹「后台已中断」（#97 加固）。
   */
  function startLivenessWatch() {
    stopLivenessWatch();
    livenessMissCount = 0;
    livenessQueryFailStreak = 0;
    livenessQueryFailWarned = false;
    livenessTimer = setInterval(async () => {
      if (!currentStreamingAssistantId) { stopLivenessWatch(); return; }
      const sid = sessionStore.activeSessionId;
      if (!sid) return;
      try {
        const snap = await chatApi.getTaskState(sid);
        // #247（扫描 P0-7）：查询失败时 isRunning/hasPendingInterrupt 是不可信降级值，
        // 绝不能让「查不到」累计成 miss——否则运行中任务会被假 done 收敛并污染历史执行流。
        if (snap.queryFailed) {
          // #247：单次查询失败绝不累计成 miss（防误杀运行中任务）。
          livenessMissCount = 0;
          // #260-修正（三轮审查 P0）：持续失败只做「一次性状态未知提示」，绝不收敛。
          // 原实现调用 convergeDeadRun(quiet:false)——它会 notifyBackendCancel 真杀掉运行中的任务、
          // 标 error 终态、弹红色错误，与 #247「查询失败≠已结束」直接冲突。这里改为：
          // 保留运行态、不杀任务、不停看门狗（后端恢复后 queryFailed=false 自动回到正常判定），
          // 仅通过日志 + 一次性 server_log 提示用户「状态未知」，把决定权交还用户。
          if (++livenessQueryFailStreak >= LIVENESS_QUERYFAIL_MAX && !livenessQueryFailWarned) {
            livenessQueryFailWarned = true;
            console.warn(`[useAgent] 失联看门狗：会话 ${sid} 连续 ${LIVENESS_QUERYFAIL_MAX} 次查询失败，任务状态未知（不收敛、不杀任务）`);
            pushServerLog("warn", `已连续 ${LIVENESS_QUERYFAIL_MAX} 次无法确认后台任务状态，任务可能仍在运行。请检查服务状态或手动刷新页面查看。`, new Date().toISOString());
          }
          return;
        }
        livenessQueryFailStreak = 0;
        livenessQueryFailWarned = false;
        // HITL 暂停/等待确认：视为存活，重置 miss，不收敛（#97 加固）。
        if (snap.hasPendingInterrupt) { livenessMissCount = 0; return; }
        if (snap.isRunning === false && currentStreamingAssistantId) {
          if (++livenessMissCount >= 2) {
            // quiet=true：后端权威回报「无在途运行且无挂起中断」→ 任务已正常结束（done 事件丢失），
            // 静默收敛即可，不得误报「后台连接已中断/Agent 出错」（红色报错仅留给 WS 真不可达场景）。
            convergeDeadRun(sid, "⚠️ 后台连接已中断，任务已结束（未收到完成信号）。", { quiet: true });
          }
        } else {
          livenessMissCount = 0;
        }
      } catch {
        // 后端不可达：交给 WS 重连/close 兜底，不计入 miss（避免误判把健康运行误杀）
      }
    }, 3000);
  }

  /** #95：停止失联看门狗 */
  function stopLivenessWatch() {
    if (livenessTimer) { clearInterval(livenessTimer); livenessTimer = null; }
  }

  /**
   * 问题7/§4.7（resume 完整版）：切回仍在运行任务的会话时，重建 WS 连接订阅后续流式事件。
   * 与 sendMessage 不同：不创建新 assistant 消息（已有），只建 WS + 挂事件处理器，
   * 后续 text/task_step/tool 等事件直接追加到现有消息流。
   */
  async function resumeWS(sessionId: string) {
    // P1-2/P2-9/P2-10：重建 WS 前清空上一会话遗留的兜底定时器、后台子任务卡片与无界集合
    clearTaskDoneFallback();
    sharedSubagentTasks.value = {};
    summaryStarted.clear();
    if (currentWS) return; // 已有连接，不重复建
    // 找到最后一条 assistant 消息作为追加目标
    const lastAssistant = [...chatStore.messages].reverse().find((m) => m.role === "assistant");
    if (!lastAssistant) return; // 无 assistant 消息，无法续接
    const assistantId = lastAssistant.id;
    // #95：记录在途助手消息，供失联看门狗精准收敛
    currentStreamingAssistantId = assistantId;
    // #103 续：冷启动宽限 15s——窗口内若因「快照滞后报运行中 → 看门狗确认已结束」而静默收敛，
    // 完全无感复位（不补「后台任务已结束」系统提示）；真实运行中断（resume 15s 后死亡）仍正常提示。
    resumeGraceUntil = Date.now() + 15_000;

    const { createChatWS } = await import("../api/chat");
    // #275（三轮审查 P1）：resume 同样走代次隔离——旧 WS（如取消时保留的那条）的迟到
    // done 不得串扰本次续接的状态机。
    const myEpoch = ++wsEpoch;
    currentWS = createChatWS(sessionId);
    // #95：运行中会话续接后同样启动失联看门狗
    startLivenessWatch();
    // #94：resume 时点亮「运行态」的活动事件类型（done/error/close/task_done 等由各自分支收尾，不在此预置）
    const ACTIVITY_EVENT_TYPES = new Set<string>([
      "thinking", "text", "tool_start", "tool_end", "task_step", "task_plan",
      "task_simple", "interrupt", "file_changed", "server_log", "trace",
      "context_hint", "context_usage", "cost_update",
    ]);
    currentWS.onEvent((msg: WSMessage) => {
      // #275：代次隔离（同 sendMessage）——只处理本代连接事件，旧 WS 迟到事件一律丢弃。
      if (myEpoch !== wsEpoch) return;
      recordSegments(msg, assistantId);
      // #243：resume 续接同样增量落库（复用同一个 assistantId）
      if (ACTIVITY_FLUSH_TYPES.has(msg.type)) scheduleActivityFlush(sessionId, assistantId);
      // #94（修正）：resume 续接时的「运行态」点亮是**次要**安全网。
      // 权威初始态已由 session.ts 在切回/刷新时按后端 snapshot.isRunning 直接设定（真运行→运行中，已完成→就绪）。
      // 本处仅在「会话因挂起中断/计划挂起被打开、随后用户批准后后台真正启动新一轮运行」时，
      // 首个真实活动事件到达才补置 isRunning=true，覆盖 HITL resume → 批准 → 运行的窗口。
      if (!isRunning.value && ACTIVITY_EVENT_TYPES.has(msg.type)) {
        isRunning.value = true;
        startElapsedTimer();
        chatStore.setStreaming(true);
        chatStore.updateMessage(assistantId, { streaming: true });
      }
      switch (msg.type) {
        // #250（扫描 P1-1）：resume 此前缺这三个 case——重连提示不更新，
        // 运行中补充消息收到 ok=false 时被静默丢弃而非转队列。
        case "connected":
          sharedReconnecting.value = false;
          sharedReconnectAttempt.value = 0;
          break;
        case "reconnecting":
          sharedReconnecting.value = true;
          sharedReconnectAttempt.value = (msg.attempt as number) || 0;
          break;
        case "inject_ack":
          if (msg.ok === false && msg.content) {
            const sid = sessionStore.activeSessionId;
            if (sid) {
              queueStore.enqueue(sid, msg.content);
              ElMessage.warning("Agent 已结束，补充已转入发送队列");
            }
          }
          break;
        case "queue_state":
          // §3.1：服务端队列状态广播（策略/深度），resume 续接路径同样接收。
          if (msg.queuePolicy) queueStore.setServerPolicy(sessionId, msg.queuePolicy);
          queueStore.setServerDepth(sessionId, msg.queueDepth ?? 0);
          break;
        case "thinking":
          // §H2：断线重连续接时同样累积推理流（chat→气泡，plan/step→右栏）
          if (msg.phase === "chat") {
            if (msg.content) chatStore.appendThinking(assistantId, msg.content);
          } else {
            taskStore.setThinking(msg.phase || "step", msg.content || "", msg.stepId);
          }
          break;
        case "text":
          sharedPlanningStatus.value = "";
          // P2-5：与 sendMessage 主路径一致，气泡内联文本截断在 SUMMARY 标记之前（卡片为唯一来源）。
          {
            const rawText = msg.content || "";
            const SUMMARY_MARK = "\u2063SUMMARY\u2063";
            const sIdx = rawText.indexOf(SUMMARY_MARK);
            const textBody = sIdx >= 0 ? rawText.slice(0, sIdx) : rawText;
            if (!isRetryNoise(textBody)) {
              chatStore.appendContent(assistantId, textBody);
            }
          }
          break;
        case "tool_start":
          {
            const tcId = msg.toolCallId || crypto.randomUUID();
            const needsApproval = msg.requiresApproval || false;
            activeToolName.value = msg.toolName || "未知工具";
            activeToolStatus.value = needsApproval ? "awaiting_approval" : "running";
            chatStore.addActiveToolCall({
              id: tcId,
              name: msg.toolName || "未知工具",
              status: needsApproval ? "awaiting_approval" : "running",
              params: msg.params,
              riskLevel: msg.riskLevel || "safe",
              requiresApproval: needsApproval,
            });
            // §H2：断线重连路径同样把工具调用写进消息本体
            chatStore.addMessageToolCall(assistantId, {
              id: tcId,
              name: msg.toolName || "未知工具",
              args: JSON.stringify(msg.params ?? {}),
            });
            if (msg.params) chatStore.appendContent(assistantId, `\n🔧 调用工具: ${msg.toolName || ""}\n`);
          }
          break;
        case "tool_end":
          {
            activeToolStatus.value = "completed";
            chatStore.updateActiveToolCall(msg.toolCallId || "", { status: "success", result: msg.result });
            // §H2：断线重连路径同样把工具结果写进消息本体（主路径已有，这里补齐）
            const result = msg.result as ToolResult | undefined;
            const success = result?.success !== false;
            chatStore.addToolResult(assistantId, msg.toolName || "", {
              success,
              output: success ? (typeof result?.output === "string" ? result.output : undefined) : undefined,
              error: success ? undefined : (typeof result?.error === "string" ? result.error : (typeof result?.output === "string" ? result.output : undefined)),
            }, msg.toolCallId ? { toolCallId: msg.toolCallId } : undefined);
            activeToolName.value = "";
            activeToolStatus.value = "";
          }
          break;
        case "plan_preview":
          // #167：重连后若仍在规划中，实时预览同样要落到右栏（历史不落库，只接实时流）
          if (Array.isArray(msg.planPreview)) taskStore.setPlanPreview(msg.planPreview);
          break;
        case "task_plan":
          if (msg.planId) {
            taskStore.setPlan(msg.planId);
            // 修复：原用 updateStep 逐个置 pending，但 updateStep 只更新**已存在**的步骤 →
            // resume 时 steps 尚为空 → 任务拆分面板看不到步骤。改用 setPlanSteps 权威填充（与主路径一致）。
            if (msg.steps && msg.steps.length > 0) {
              taskStore.setPlanSteps(msg.steps);
              timelineStore.ensurePlanSteps(msg.planId, msg.steps.map((s) => ({
                id: s.id,
                index: s.index,
                title: s.title,
                status: s.status || "pending",
              })));
            }
            chatStore.addMessage({ role: "system", content: `📋 已生成执行计划（共 ${msg.steps?.length || 0} 步）` });
          }
          break;
        case "task_step":
          if (msg.stepId) {
            // §4.1 多任务修复：resume 续接时同样登记脏气泡 id（幂等），
            // 避免页面刷新中途续接的任务未被登记导致脏气泡漏藏。
            taskStore.markTaskMessage(assistantId);
            taskStore.updateStep(msg.stepId, msg.status || "running", msg.detail, msg.result as string);
          }
          break;
        case "task_done":
          if (msg.summary && typeof msg.summary !== "string") {
            taskStore.setSummary(msg.summary);
            // 与 sendMessage 主路径一致：合并执行流正文 + round_summary，避免步骤式概览覆盖成「一句话」
            const composed = composeFinalSummary(assistantId, msg.summary);
            // #75：纯问答轮 composed 为 null（无过程不产卡），跳过写入
            if (composed) {
              taskStore.setRoundSummary(assistantId, composed);
              // #25：本轮总结落库，刷新后回放（存合并后的报告，保证回放一致）
              saveRoundSummary(sessionId, assistantId, composed, { terminal: true });
            }
          }
          taskStore.setDone();
          // #250（扫描 P1-1）：resume 路径此前缺 cancelled 子分支，取消后界面会假运行 120 秒。
          // 与 sendMessage 主路径同口径：清本轮总结、立即收尾、不关 WS、通知交给 done(cancelled)。
          if (msg.status === "cancelled") {
            taskStore.clearRoundSummary(assistantId);
            taskStore.clear();
            finalizeRunTerminal(sessionId, assistantId, "done", {
              cancelled: true,
              closeWS: false,
              notify: false,
              refreshProject: true,
            });
            break;
          }
          activityStore.finalizeStream(assistantId, "done", sessionId);
          chatStore.updateMessage(assistantId, { streaming: false });
          chatStore.setStreaming(false);
          stopElapsedTimer();
          // 【#55 时序修复】与 sendMessage 主路径同理：轮末总结（最长 8s）在 task_done 之后由
          // server 补发的 done 收尾；此处提前置 false/关 WS 会排空队列并丢 round_summary 完成体。
          armTaskDoneFallback(sessionId, assistantId);
          projectStore.loadFileTree();
          projectStore.bumpChangesVersion();
          break;
        case "done":
          persistDoneRoundSummary(sessionId, assistantId);
          finalizeRunTerminal(sessionId, assistantId, "done", {
            cancelled: !!msg.cancelled,
            systemMessage: msg.cancelled ? "⚠️ 任务已被用户取消。" : undefined,
            refreshProject: true,
          });
          break;
        case "error":
          {
            const friendlyMsg = friendlyErrorMessage(msg.message || msg.content || "未知错误");
            error.value = friendlyMsg;
            finalizeRunTerminal(sessionId, assistantId, "error", {
              systemMessage: friendlyMsg,
              closeWS: !taskStore.plan?.planId,
            });
          }
          break;
        case "close":
          // #95：与 sendMessage 路径一致，去掉 isRunning 守卫，按在途消息判定收敛
          sharedReconnecting.value = false;
          sharedReconnectAttempt.value = 0;
          if (currentStreamingAssistantId) {
            convergeDeadRun(sessionId, "⚠️ 与后台的连接已断开，当前任务已结束（未收到完成信号）。");
          }
          break;
        case "file_changed":
          projectStore.loadFileTree();
          projectStore.bumpChangesVersion();
          if (msg.path) projectStore.loadFileContent(msg.path);
          if (msg.path && msg.diff != null) {
            taskStore.addFileDiff({
              path: msg.path,
              operation: msg.operation || 'modify',
              oldContent: msg.oldContent || '',
              newContent: msg.newContent || '',
              diff: msg.diff,
              additions: msg.additions || 0,
              deletions: msg.deletions || 0,
            });
          }
          break;
        case "cost_update":
          taskStore.setCost({
            inputTokens: msg.inputTokens || 0,
            outputTokens: msg.outputTokens || 0,
            estimatedCostUsd: msg.estimatedCostUsd || 0,
            tokensSource: msg.tokensSource,
          });
          break;
        case "stuck_warning":
          taskStore.setStuckWarning(msg.message || "任务可能卡死");
          break;
        case "server_log":
          pushServerLog(msg.level || "info", msg.message || "", msg.timestamp);
          break;
        case "trace":
          if (msg.entry) pushTrace(msg.entry);
          break;
        case "round_summary_delta":
          // #105：轮末总结流式增量（overview 片段），打字机式追加到对应逐轮汇总卡
          if (msg.messageId) taskStore.appendRoundSummaryDelta(msg.messageId, msg.delta || "");
          break;
        case "round_summary":
          // 问题1：轮末大模型生成的本轮对话结构化总结，写入逐轮容器（覆盖 done 的本地兜底）
          if (msg.messageId) {
            if (msg.pending) {
              // #41-问题1：服务端在开始调用 LLM 生成总结前先发 pending，前端立即渲染骨架占位，
              // 避免「执行流结束时什么都没有、几秒后总结卡凭空蹦出一整块」。
              taskStore.setRoundSummary(msg.messageId, buildPendingSummary());
            } else if (msg.summary) {
              // 与执行流正文合并，取最详细者为 overview（大模型 round_summary 为准，task_done 步骤式作补充）
              const composed = composeFinalSummary(msg.messageId, msg.summary as TaskSummary);
              if (composed) {
                taskStore.setRoundSummary(msg.messageId, composed);
                // #25：本轮总结落库，刷新后回放
                saveRoundSummary(sessionId, msg.messageId, composed, { terminal: true });
              } else {
                // #19 修复：纯问答轮 composed 为 null（无过程不产卡）→ 清除可能残留的 pending 骨架占位，
                // 否则「生成中」骨架会永远挂在对话区（round_summary pending 占位永不清除）。
                taskStore.clearRoundSummary(msg.messageId);
              }
            }
          }
          break;
        case "context_hint":
          // P2-7 / P1-4 上下文提示：累积召回轮次与话题（resume 续接路径与主路径一致）
          if (msg.hint) {
            sharedContextUsage.value.retrievedTurns = msg.hint.turnCount || 0;
            if (msg.hint.topics?.length) {
              const merged = [...sharedContextUsage.value.topics];
              for (const t of msg.hint.topics) {
                if (!merged.includes(t)) merged.push(t);
              }
              sharedContextUsage.value.topics = merged.slice(0, 8);
            }
          }
          break;
        case "context_usage":
          // P2-7 上下文用量统计：按来源拆分的 token 估算（resume 续接路径与主路径一致）
          if (msg.usage) {
            sharedContextUsage.value = { ...sharedContextUsage.value, ...msg.usage };
          }
          break;
        case "plan_resplit":
          // #113 计划动态调整：合并新步骤到任务面板，不清空已完成步骤（resume 续接路径与主路径一致）
          if (msg.steps && msg.steps.length > 0) {
            taskStore.mergePlanSteps(msg.steps.map((s: any) => ({
              id: s.id,
              title: s.title,
              description: s.description,
              status: s.status || "pending",
              safety: s.safety,
              complexity: s.complexity,
              dependencies: s.dependencies,
              parentStepId: s.parentStepId ?? null,
              depth: s.depth ?? 0,
              path: s.path ?? "",
            })));
            chatStore.addMessage({
              role: "system",
              content: `🔁 计划已动态调整（${msg.steps.length} 步）：${msg.reason || "根据实际执行情况重新分解"}`,
            });
          }
          break;
        case "task_plan_confirm":
          // 计划确认框（resume 续接路径与主路径一致）
          taskStore.setPlanConfirming(true, {
            stepsCount: msg.stepsCount || 0,
            pendingCount: msg.pendingCount || 0,
            pendingSteps: msg.pendingSteps || [],
          });
          chatStore.addMessage({
            role: "system",
            content: `⚠️ 已生成执行计划（共 ${msg.stepsCount || 0} 步，${msg.pendingCount || 0} 步需确认），请在右侧「任务」面板点击确认或取消，Agent 正在等待您的确认。`,
          });
          break;
        case "task_pause":
          {
            error.value = null;
            taskStore.setPause(msg.reason || "step_failed", msg.message || "");
            const pauseReason = msg.message || "任务执行已暂停";
            const isHitlTimeout =
              pauseReason.includes("等待响应超时") || (msg as any).reason === "user_declined";
            finalizeRunTerminal(sessionId, assistantId, "pause", {
              notify: false,
              systemMessage: isHitlTimeout
                ? "⚠️ 任务暂停：等待你的授权/响应超时，已按拒绝处理并跳过后续步骤。重新发送消息即可继续。"
                : `⚠️ 任务暂停：${friendlyErrorMessage(pauseReason)}`,
            });
          }
          break;
        case "task_simple":
          // P2-1 简单任务信号：无 Plan，标记已完成态（resume 续接路径与主路径一致）
          taskStore.setSimpleTaskDone(true);
          activityStore.finalizeStream(assistantId, "done", sessionId);
          chatStore.updateMessage(assistantId, { streaming: false });
          timelineStore.setMessageStreaming(assistantId, false);
          chatStore.setStreaming(false);
          activeToolName.value = "";
          activeToolStatus.value = "";
          // #24 修复：简单任务无 task_done，task_simple 之后到 done 之间仍有收尾窗口。挂兜底定时器防止 isRunning 卡死。
          armTaskDoneFallback(sessionId, assistantId);
          break;
        case "trust_list":
          // 信任管理面板数据回传（§4.8.2）（resume 续接路径与主路径一致）
          sharedTrustGrants.value = Array.isArray(msg.grants) ? msg.grants : [];
          break;
        case "confirm_required":
          // P2-3：遗留的单步授权确认卡（HITL 之前的第一代 confirm_required 路径），弹出确认卡交由 confirmResponse 回传。
          if (msg.confirmId) {
            chatStore.setPendingConfirmation({
              confirmId: msg.confirmId,
              message: msg.message || "需要你的确认",
              toolName: msg.toolName,
              riskLevel: msg.riskLevel,
            });
            activeToolStatus.value = "awaiting_approval";
          }
          break;
        case "interrupt":
          if (msg.interruptId) {
            // 复用闭包已捕获的 taskStore（resumeWS 是定义在 useAgent 内的闭包，可直接访问）；
            // 字段对齐主流程 sendMessage 的 interrupt 分支，确保 InterruptCard 正常渲染。
            taskStore.setInterrupt({
              interruptId: msg.interruptId,
              stepId: msg.stepId,
              planId: msg.planId,
              kind: msg.kind || "confirm",
              title: msg.title || "需要你的确认",
              message: msg.message,
              options: msg.options,
              allowCustom: msg.allowCustom,
              mask: msg.mask,
              placeholder: msg.placeholder,
              impact: msg.impact,
              riskLevel: (msg.riskLevel as "safe" | "risky" | "dangerous" | undefined) || undefined,
              // #61：结构化工具名 / 脱敏入参 / 关键命令摘要（resume 路径与主路径字段对齐）
              toolName: msg.toolName,
              params: (msg.params as Record<string, unknown> | undefined) || undefined,
              commandPreview: msg.commandPreview,
              // #61 步骤级授权：无具体工具时下发步骤描述（resume 路径与主路径字段对齐）
              stepPreview: msg.stepPreview,
              allowRemember: msg.allowRemember,
            });
            activeToolStatus.value = "awaiting_approval";
            // #1209-7：授权/提问需要人工介入时发系统通知（此前只有终态成功/失败才会弹）。
            void notificationsStore.recordApprovalRequest({
              interruptId: msg.interruptId,
              sessionId: sessionStore.activeSessionId || "",
              title: msg.kind === "batch" ? "Agent 需要你回答问题" : "Agent 等待授权",
              body: String(msg.title || msg.message || msg.toolName || "请查看墨坊中的授权卡片").slice(0, 140),
            });
            // #47：批量问卷（kind=batch）在本轮执行流内落「向用户提问」段，回答后回显（非末尾卡片）
            if (msg.kind === "batch" && Array.isArray(msg.questions)) {
              activityStore.pushAsk(assistantId, {
                id: msg.interruptId,
                kind: "ask",
                status: "asked",
                questions: msg.questions,
                ts: new Date().toISOString(),
              });
            }
          }
          break;
        case "interrupt_closed":
          // #57：超时/断线自动拒绝广播——关闭仍挂着的授权/提问卡，清 awaiting_approval
          if (msg.interruptId && taskStore.pendingInterrupt?.interruptId === msg.interruptId) {
            taskStore.clearInterrupt();
          }
          if (activeToolStatus.value === "awaiting_approval") {
            activeToolStatus.value = "";
          }
          break;
        case "ask_resolved":
          // #47：批量问卷已解决，把结构化问答写入内联执行流的「向用户提问」段（回答回显）
          if (msg.interruptId && Array.isArray(msg.items)) {
            activityStore.updateAsk(assistantId, msg.interruptId, {
              status: "answered",
              answers: msg.items.map((i) => ({
                qid: i.qid,
                kind: i.kind,
                answerText: i.answerText,
                supplement: i.supplement,
              })),
            });
          }
          break;
        default:
          break;
      }
    });
    // #94：运行态已由上方「首个活动事件」按需点亮，此处不再无条件置 true（避免已完成会话打开即闪「运行中」）
    // #250（扫描 P1-1）：此前无 catch —— 握手超时会产生未处理 Promise rejection，且界面停在假运行态。
    try {
      await withTimeout(currentWS.whenReady(), 15000, "WebSocket 连接");
    } catch (err) {
      console.warn(`[useAgent] resumeWS WebSocket 握手失败 session=${sessionId}`, err);
      convergeDeadRun(sessionId, "⚠️ 续接连接握手超时，已恢复界面状态并通知后台停止任务。");
    }
  }

  /**
   * P2 斜杠命令分发：解析 /cmd args 并本地处理（不发给 LLM）。
   * 支持的命令：/clear /model /session /help /rules。
   */
  async function handleSlashCommand(raw: string) {
    const parts = raw.slice(1).split(/\s+/).filter(Boolean);
    const cmd = (parts[0] || "").toLowerCase();
    const args = parts.slice(1);
/**
 * 把一段系统提示文本写入会话消息流（用于自动回复/提示注入）。
 * @param text 系统消息内容
 */
    const reply = (text: string) => chatStore.addMessage({ role: "system", content: text });

    switch (cmd) {
      case "clear":
        chatStore.clearMessages();
        taskStore.clear();
        reply("🧹 已清空当前会话的对话与任务面板。");
        break;
      case "model":
        await handleModelCommand(args, reply);
        break;
      case "session":
        await handleSessionCommand(args, reply);
        break;
      case "rules":
        await handleRulesCommand(reply);
        break;
      case "help":
        reply(
          "可用命令：\n" +
          "  /clear            清空当前会话的对话与任务面板\n" +
          "  /model            切换/设置模型（/model 列出并循环切换，/model <id> 指定）\n" +
          "  /session          查看会话列表（/session new 新建，/session <序号或id> 切换）\n" +
          "  /rules            读取当前工作目录下的项目规则文件\n" +
          "  /help             显示本帮助\n" +
          "提示：在输入框输入 @ 可唤起文件选择，把文件内容注入到消息中。",
        );
        break;
      default:
        reply(`未知命令：/${cmd}\n输入 /help 查看可用命令。`);
    }
  }

  /** /model：列出并切换或指定当前厂商模型 */
  async function handleModelCommand(args: string[], reply: (t: string) => void) {
    const provider = settingsStore.activeProvider;
    if (!provider) {
      reply("未配置模型提供商，请先在设置中选择一个厂商。");
      return;
    }
    const models = provider.models && provider.models.length
      ? provider.models
      : [{ id: provider.model, name: provider.model }];
    if (args.length === 0) {
      const idx = models.findIndex((m) => m.id === provider.model);
      const next = models[(idx + 1) % models.length] || models[0];
      settingsStore.setActiveModel(next.id);
      await settingsStore.saveToServer();
      reply(`🔁 已切换到模型：${next.name}（${next.id}）\n可用模型：${models.map((m) => m.name).join("、")}`);
      return;
    }
    const target = args.join(" ");
    const found = models.find((m) => m.id === target || m.name === target);
    if (found) {
      settingsStore.setActiveModel(found.id);
      await settingsStore.saveToServer();
      reply(`✅ 已设置模型：${found.name}（${found.id}）`);
    } else {
      reply(`未找到模型「${target}」。可用模型：${models.map((m) => `${m.name}(${m.id})`).join("、")}`);
    }
  }

  /** /session：列出 / 新建 / 切换会话 */
  async function handleSessionCommand(args: string[], reply: (t: string) => void) {
    if (args.length === 0 || args[0] === "list") {
      const list = sessionStore.sessions
        .map((s, i) => `${i + 1}. ${s.name}${s.id === sessionStore.activeSessionId ? " (当前)" : ""}`)
        .join("\n");
      reply(`会话列表：\n${list || "（暂无会话）"}\n使用 /session new 新建，/session <序号或id> 切换。`);
      return;
    }
    if (args[0] === "new") {
      const name = args.slice(1).join(" ") || `会话 ${(sessionStore.sessions.length || 0) + 1}`;
      const ws = projectStore.rootPath || (await projectStore.fetchDefaultWorkspace());
      const session = await sessionStore.createSession(name, ws, settingsStore.activeProvider?.model || "unknown");
      await sessionStore.switchSession(session.id);
      activityStore.reset();
      // #25 修复：切换会话时同步清空子代理进度卡片（跨会话残留），避免上一会话的后台子任务卡片泄漏到新会话。
      sharedSubagentTasks.value = {};
      reply(`✅ 已新建并切换到会话：${session.name}`);
      return;
    }
    const key = args[0];
    let target = sessionStore.sessions.find((s) => s.id === key);
    if (!target) {
      const idx = parseInt(key, 10);
      if (!Number.isNaN(idx) && idx >= 1 && idx <= sessionStore.sessions.length) {
        target = sessionStore.sessions[idx - 1];
      }
    }
    if (target) {
      await sessionStore.switchSession(target.id);
      activityStore.reset();
      reply(`✅ 已切换到会话：${target.name}`);
    } else {
      reply(`未找到会话「${key}」。使用 /session list 查看全部会话。`);
    }
  }

  /** /rules：读取当前工作目录下的项目规则文件 */
  async function handleRulesCommand(reply: (t: string) => void) {
    const root = projectStore.rootPath;
    if (!root) {
      reply("尚未设置工作目录，无法读取项目规则。请先在右上角选择工作目录。");
      return;
    }
    const candidates = [
      ".moforgerc", ".aitool/rules.md", ".aitoolrc", ".cursorrules",
      ".windsurfrules", "CLAUDE.md", "AGENTS.md", "README.md",
    ];
    for (const rel of candidates) {
      const path = `${root}/${rel}`;
      try {
        const res = await fetch(`/api/project/file?path=${encodeURIComponent(path)}${sessionQuery()}`, {
          headers: { ...getAuthHeaders() },
        });
        if (res.ok) {
          const data = await res.json();
          if (typeof data.content === "string" && data.content.trim()) {
            reply(`📋 项目规则（${rel}）：\n\n${data.content.slice(0, 4000)}`);
            return;
          }
        }
      } catch { /* ignore */ }
    }
    reply("未在当前工作目录找到项目规则文件（已尝试 .moforgerc / .aitool/rules.md / .aitoolrc / .cursorrules / .windsurfrules / CLAUDE.md / AGENTS.md / README.md）。");
  }

  /** 返回当前会话 id 的 query 串（供 /api/project/file 做越界保护） */
  function sessionQuery(): string {
    const id = sessionStore.activeSessionId;
    return id ? `&workspaceId=${encodeURIComponent(id)}` : "";
  }

  /**
   * P2 @文件提及：扫描 outgoing 文本中的 @相对路径 引用，解析为工作区内的真实文件，
   * 拉取内容并追加为 fenced 代码块。无法解析的 @引用保持原样（不当作文件）。
   */
  async function resolveMentions(text: string): Promise<string> {
    if (!sessionStore.activeSessionId) return text;
    const re = /(^|\s)@([^\s@]+)/g;
    const matches = [...text.matchAll(re)];
    if (!matches.length) return text;

    const injected: string[] = [];
    const seen = new Set<string>();
    for (const m of matches) {
      const token = m[2];
      const abs = resolveFilePath(token);
      if (!abs || seen.has(abs)) continue;
      seen.add(abs);
      try {
        const res = await fetch(`/api/project/file?path=${encodeURIComponent(abs)}${sessionQuery()}`, {
          headers: { ...getAuthHeaders() },
        });
        if (res.ok) {
          const data = await res.json();
          if (typeof data.content === "string" && data.content.length > 0) {
            const lang = langFromPath(abs);
            injected.push(`--- 引用文件：${token} ---\n\`\`\`${lang}\n${data.content}\n\`\`\``);
          }
        }
      } catch { /* ignore */ }
    }
    if (injected.length === 0) return text;
    return `${text}\n\n${injected.join("\n\n")}`;
  }

  /** 在文件树中按相对路径/文件名解析出绝对路径 */
  function resolveFilePath(token: string): string | null {
    const norm = token.replace(/\\/g, "/");
    const find = (items: ProjectFile[]): string | null => {
      for (const it of items) {
        if (it.type === "file") {
          const p = it.path.replace(/\\/g, "/");
          if (p === norm || p.endsWith("/" + norm) || it.name === norm) return p;
        }
        if (it.children && it.children.length) {
          const r = find(it.children);
          if (r) return r;
        }
      }
      return null;
    };
    return find(projectStore.files);
  }

  /** 由扩展名推断 markdown 代码块语言提示 */
  function langFromPath(abs: string): string {
    const ext = abs.split(".").pop()?.toLowerCase() || "";
    const map: Record<string, string> = {
      ts: "typescript", tsx: "tsx", js: "javascript", jsx: "jsx", mjs: "javascript", cjs: "javascript",
      vue: "vue", json: "json", md: "markdown", py: "python", java: "java", go: "go", rs: "rust",
      c: "c", cpp: "cpp", h: "c", hpp: "cpp", html: "html", css: "css", scss: "scss", less: "less",
      sh: "bash", zsh: "bash", yml: "yaml", yaml: "yaml", toml: "toml", xml: "xml", sql: "sql",
      txt: "text",
    };
    return map[ext] || "";
  }

  return {
    isReady: readonly(isReady),
    isRunning: readonly(isRunning),
    elapsed: readonly(elapsed),
    activeToolName: readonly(activeToolName),
    activeToolStatus: readonly(activeToolStatus),
    error: readonly(error),
    contextUsage: readonly(sharedContextUsage),
    reconnecting: readonly(sharedReconnecting),
    reconnectingAttempt: readonly(sharedReconnectAttempt),
    planningStatus: readonly(sharedPlanningStatus),
    initialize,
    sendMessage,
    sendNowContent,
    sendNow,
    retryQueueItem,
    cancelRequest,
    confirmResponse,
    planConfirmResponse,
    submitInterrupt,
    fetchTrustGrants,
    revokeTrustGrant,
    trustGrants: readonly(sharedTrustGrants),
    /** 功能 D：进行中/已完成的子代理任务视图（对话区「后台子任务」卡片数据源） */
    subagentTasks: readonly(sharedSubagentTasks),
    clearError,
    regenerate,
    cleanupWS,
    cancelSession,
    resumeWS,
    setRunning,
    hydrateContextUsage,
  };
}

/**
 * 判断一段文本是否为「自动重试噪声」。
 *
 * 后端 agent-loop 在 LLM 限流/临时错误时会自动重试，并通过以下渠道把重试过程
 * 透传给前端：
 *  - `text` 事件：`\n[重试 N/M，等待 Xs...]`
 *  - `task_step`(running) 的 detail：`第 N 次重试: <error>`
 *  - `task_step`(failed) 的 detail：`...已尝试 N 次同方式重试 + M 次替代方式。`
 *
 * 这些文本是过程噪声，不应重复刷到对话区；用户只需在最后看到一次「失败原因」
 * （由 task_pause 事件给出）。右栏任务面板仍保留步骤级重试详情，不丢失信息。
 *
 * @param text 待判断的文本
 * @returns 是否为重试噪声
 */
function isRetryNoise(text: string): boolean {
  if (!text) return false;
  return (
    /\[重试\s*\d+\/\d+，等待\s*\d+s\.\.\.\]/.test(text) ||
    /第\s*\d+\s*次重试/.test(text) ||
    /已尝试\s*\d+\s*次同方式重试/.test(text)
  );
}

/**
 * #165：把后端 progress/heartbeat 文本映射为执行流阶段标签。
 * 后端在意图分析阶段发「正在分析需求…」、规划阶段才发「正在规划执行步骤…」，
 * 两者对用户的含义完全不同（后者才真的会产出步骤清单），不能共用一个标签。
 * @param message 后端 progress 文本
 * @returns 阶段标签
 */
function planStageLabel(message?: string): string {
  const m = message || "";
  if (m.includes("规划") || m.includes("拆解") || m.includes("步骤")) return "任务拆解中";
  return "分析需求中";
}

/**
 * 将后端/模型的原始错误字符串转换为对用户友好的中文提示。
 *
 * 针对常见错误（401/403/404/429/超时/网络不可达等）返回对应的排查建议，
 * 无法归类时回退为 `模型调用失败: <原始信息>`。
 *
 * @param raw 原始错误消息
 * @returns 人话化的错误提示
 */
function friendlyErrorMessage(raw: string): string {
  const lower = raw.toLowerCase();
  if (lower.includes("401") || lower.includes("unauthorized") || lower.includes("invalid api key") || lower.includes("incorrect api key")) {
    return "API Key 无效，请在右上角设置中配置正确的模型 API Key";
  }
  if (lower.includes("free quota") || lower.includes("quota exhausted") || lower.includes("免费额度") || lower.includes("额度已用尽")) {
    return "当前模型免费额度已耗尽，请在对应平台充值后重试，或切换到其他模型 / 关闭「仅免费」限制";
  }
  if (lower.includes("403") || lower.includes("forbidden")) {
    return "API 访问被拒绝，请检查 API Key 权限或模型可用性";
  }
  if (lower.includes("404") || lower.includes("not found") || lower.includes("model not found")) {
    return "模型不存在，请在设置中更换模型名称或检查 baseURL 是否正确";
  }
  if (lower.includes("429") || lower.includes("rate") || lower.includes("too many requests")) {
    return "请求过于频繁，请稍后重试或切换模型";
  }
  if (lower.includes("econnrefused") || lower.includes("connection refused") || lower.includes("cannot connect")) {
    return "无法连接模型服务，请检查 baseURL 地址是否正确，或网络是否可达";
  }
  if (lower.includes("timeout") || lower.includes("etimedout")) {
    return "模型响应超时，请检查网络连接或切换模型重试";
  }
  if (lower.includes("fetch failed") || lower.includes("network")) {
    return "网络连接失败，请检查 baseURL 是否正确，或模型服务是否可用";
  }
  if (
    lower.includes("tool messages need a resolvable tool name") ||
    lower.includes("resolvable tool") ||
    lower.includes("invalid tool") ||
    (lower.includes("400") && (lower.includes("tool") || lower.includes("tool_call")))
  ) {
    return "模型拒绝了请求：历史上下文中的工具调用消息不完整（工具结果与调用不匹配）。通常由「上下文预算过低（建议 ≥ 32768）导致历史被过度裁剪」引起。建议：把设置中的「上下文窗口(token)」调到 32768 及以上，或换用对协议更宽松的模型（如 qwen / deepseek），或开一个新会话重试。";
  }
  return `模型调用失败: ${raw}`;
}
