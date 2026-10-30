/**
 * 能力 B：Agent 循环轨迹的本地缓冲（TracePanel 数据源）。
 *
 * 后端经 WebSocket 下发 `trace` 事件（四类 kind：context / llm_request / llm_response / tool），
 * 由 useAgent 转发到此处；TracePanel 按当前会话订阅对应数组做实时渲染与回放。
 * 按 sessionId 分桶，保留最近 MAX_PER_SESSION 条，避免无限增长。
 *
 * #162 两层加载：本文件同时承载「轮次组头」桶 `traceRoundsBySession`。
 * 组头来自 GET /api/stats/trace/rounds（SQL 聚合，一次拿全会话、不含明细）；
 * 明细只在用户展开某轮时经 ensureRoundDetail 按 roundId 懒取，落进 `traceBySession`。
 * 实时 WS 条目由 pushTrace 同步折算进组头，使正在运行的一轮无需刷新即可出现在列表里。
 */
import { reactive } from "vue";
import type { TraceEntry } from "@ai-tool/core";
import { getAuthHeaders } from "../api/auth";

/** 各会话的轨迹缓冲，按 sessionId 分桶 */
export const traceBySession = reactive<Record<string, TraceEntry[]>>({});

const MAX_PER_SESSION = 2000;

/**
 * 轮次组头（与 core 的 TraceRoundHeader 同构）。
 * 前端本地声明而非从 @ai-tool/core 导入：避免类型依赖尚未重建的 core dist。
 */
export interface TraceRoundHeader {
  /** 分组键：有 roundId 用 roundId；老数据回退 `day#turn#userQuestion` */
  key: string;
  roundId: string | null;
  round: number;
  day: string;
  question: string;
  total: number;
  tools: number;
  failed: number;
  byKind: Record<string, number>;
  lastTs: string;
  tokens: { prompt: number; completion: number; cache: number; total: number };
}

/** 各会话的轮次组头，按 sessionId 分桶（倒序：最新轮在前） */
export const traceRoundsBySession = reactive<Record<string, TraceRoundHeader[]>>({});

/** 已加载/加载中的轮次明细，键为 `${sessionId}::${组头key}`；用于展开时拉取与 loading 态 */
const roundDetailState = reactive<Record<string, "loading" | "loaded">>({});

/** 组头分组键：与 core getTraceRounds 的 SQL 口径严格一致（前端按此把明细归到对应组头） */
export function headerKey(e: { roundId?: string | null; day?: string; ts?: string; turn?: number; userQuestion?: string }): string {
  if (e.roundId) return e.roundId;
  const day = e.day || (e.ts || "").slice(0, 10);
  return `${day}#${e.turn ?? 0}#${(e.userQuestion || "").trim()}`;
}

/** 取某会话的组头列表（最新在前）。 */
export function getRoundHeaders(sessionId: string): TraceRoundHeader[] {
  return traceRoundsBySession[sessionId] || [];
}

export function isRoundDetailLoading(sessionId: string, key: string): boolean {
  return roundDetailState[`${sessionId}::${key}`] === "loading";
}

export function isRoundDetailLoaded(sessionId: string, key: string): boolean {
  return roundDetailState[`${sessionId}::${key}`] === "loaded";
}

/** 追加一条轨迹（由 useAgent 在收到 trace 事件时调用），并把计数折算进所属轮组头。 */
export function pushTrace(entry: TraceEntry): void {
  if (!entry || !entry.sessionId) return;
  const arr = traceBySession[entry.sessionId] || (traceBySession[entry.sessionId] = []);
  arr.push(entry);
  if (arr.length > MAX_PER_SESSION) {
    arr.splice(0, arr.length - MAX_PER_SESSION);
  }
  mergeLiveHeader(entry);
}

/**
 * 把实时 WS 条目折算进组头：使「正在运行的一轮」在列表里即时可见并累加计数，
 * 不必等刷新。服务端聚合（loadTraceRounds）会整体覆盖本桶，届时以聚合结果为准。
 */
function mergeLiveHeader(entry: TraceEntry): void {
  const sid = entry.sessionId;
  const list = traceRoundsBySession[sid] || (traceRoundsBySession[sid] = []);
  const key = headerKey(entry);
  let h = list.find((x) => x.key === key);
  if (!h) {
    h = {
      key,
      roundId: entry.roundId || null,
      round: entry.round ?? entry.turn ?? 0,
      day: entry.day || (entry.ts || "").slice(0, 10),
      question: (entry.userQuestion || "").trim(),
      total: 0,
      tools: 0,
      failed: 0,
      byKind: { context: 0, llm_request: 0, llm_response: 0, tool: 0 },
      lastTs: "",
      tokens: { prompt: 0, completion: 0, cache: 0, total: 0 },
    };
    list.unshift(h);
  }
  h.total += 1;
  if (entry.kind === "tool") {
    h.tools += 1;
    // 工具成败以 core 的 success 字段为准（与 roundToolStats 同口径），不从错误文案猜
    if (entry.success === false) h.failed += 1;
  }
  h.byKind[entry.kind] = (h.byKind[entry.kind] || 0) + 1;
  if (entry.userQuestion && !h.question) h.question = entry.userQuestion.trim();
  if ((entry.ts || "") > h.lastTs) h.lastTs = entry.ts || "";
  const tu = entry.tokenUsage;
  if (tu) {
    h.tokens.prompt += tu.prompt || 0;
    h.tokens.completion += tu.completion || 0;
    h.tokens.cache += tu.cache || 0;
    h.tokens.total += tu.total || 0;
  }
}

/** 读取某会话的全部轨迹（按到达顺序）。 */
export function getTraces(sessionId: string): TraceEntry[] {
  return traceBySession[sessionId] || [];
}

/**
 * 第一层：拉取某会话全部轮次组头（切换会话/刷新/手动刷新时调用，§7.2）。
 *
 * 后端 GET /api/stats/trace/rounds 返回 { rounds }（SQL 聚合，不含 entry_json）。
 * 组头整体替换；已加载的明细保留在 traceBySession 里不丢，避免重复拉取。
 */
export async function loadTraceRounds(sessionId: string): Promise<void> {
  if (!sessionId) return;
  try {
    const res = await fetch(`/api/stats/trace/rounds?sessionId=${encodeURIComponent(sessionId)}`, {
      headers: { ...getAuthHeaders() },
    });
    if (!res.ok) return;
    const data = await res.json();
    const incoming: TraceRoundHeader[] = Array.isArray(data.rounds) ? data.rounds : [];
    // 保留实时 WS 已折算出、但聚合结果里还没有的在跑轮次（刷新瞬间不闪空）
    const local = traceRoundsBySession[sessionId] || [];
    const byKey = new Map<string, TraceRoundHeader>();
    for (const h of incoming) byKey.set(h.key, h);
    for (const h of local) if (!byKey.has(h.key)) byKey.set(h.key, h);
    const merged = Array.from(byKey.values()).sort((a, b) => (b.lastTs || "").localeCompare(a.lastTs || ""));
    traceRoundsBySession[sessionId] = merged;
  } catch {
    /* 网络异常不致命，实时 WS 仍会补充组头 */
  }
}

/**
 * 第二层：展开某轮时懒取该轮明细（同轮只拉一次，重复调用直接返回）。
 *
 * 后端 GET /api/stats/trace/detail：有 roundId 按 roundId 取，老数据回退 day+turn。
 * 结果按 id 去重合并进 traceBySession，实时 WS 已到达的条目优先保留。
 */
export async function ensureRoundDetail(sessionId: string, header: TraceRoundHeader): Promise<void> {
  if (!sessionId || !header) return;
  const sk = `${sessionId}::${header.key}`;
  if (roundDetailState[sk]) return;
  roundDetailState[sk] = "loading";
  try {
    const qs = header.roundId
      ? `roundId=${encodeURIComponent(header.roundId)}`
      : `day=${encodeURIComponent(header.day)}&turn=${header.round}`;
    const res = await fetch(`/api/stats/trace/detail?sessionId=${encodeURIComponent(sessionId)}&${qs}`, {
      headers: { ...getAuthHeaders() },
    });
    if (!res.ok) {
      delete roundDetailState[sk];
      return;
    }
    const data = await res.json();
    const incoming: TraceEntry[] = Array.isArray(data.entries) ? data.entries : [];
    const existing = traceBySession[sessionId] || (traceBySession[sessionId] = []);
    const byId = new Set(existing.map((e) => e.id));
    for (const e of incoming) if (e.id && !byId.has(e.id)) existing.push(e);
    existing.sort((a, b) => (a.ts || "").localeCompare(b.ts || ""));
    if (existing.length > MAX_PER_SESSION) existing.splice(0, existing.length - MAX_PER_SESSION);
    roundDetailState[sk] = "loaded";
  } catch {
    delete roundDetailState[sk];
  }
}

/** 切换会话时清空指定会话的轨迹（不传 sessionId 则清空全部）。 */
export function clearTrace(sessionId?: string): void {
  if (!sessionId) {
    for (const k of Object.keys(traceBySession)) delete traceBySession[k];
    for (const k of Object.keys(traceRoundsBySession)) delete traceRoundsBySession[k];
    for (const k of Object.keys(roundDetailState)) delete roundDetailState[k];
  } else {
    delete traceBySession[sessionId];
    delete traceRoundsBySession[sessionId];
    const prefix = `${sessionId}::`;
    for (const k of Object.keys(roundDetailState)) if (k.startsWith(prefix)) delete roundDetailState[k];
  }
}

/**
 * 能力 B-2：从后端拉取某会话的历史「Agent 执行过程」执行流并回放（§7.2，刷新不丢）。
 * 后端 GET /api/stats/activity?sessionId= 返回 { streams: { [messageId]: segments[] } }。
 */
export async function loadActivity(sessionId: string): Promise<Record<string, unknown[]>> {
  if (!sessionId) return {};
  try {
    const res = await fetch(
      `/api/stats/activity?sessionId=${encodeURIComponent(sessionId)}`,
      { headers: { ...getAuthHeaders() } },
    );
    if (res.ok) {
      const data = await res.json();
      if (data && data.streams && typeof data.streams === "object") {
        return data.streams as Record<string, unknown[]>;
      }
    }
  } catch {
    /* 网络异常不致命，实时 WS 仍会补充 */
  }
  return {};
}

/**
 * 能力 B-2：把某条消息的执行流落库到后端（轮次终态收敛时调用，替代原 localStorage 方案）。
 * 后端 POST /api/stats/activity 落地 agent_activity 表（落 ~/.mofang/sessions.db，隐私本地）。
 */
export async function saveActivity(
  sessionId: string,
  messageId: string,
  segments: unknown[],
): Promise<void> {
  if (!sessionId || !messageId || !Array.isArray(segments)) return;
  try {
    await fetch(`/api/stats/activity`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...getAuthHeaders() },
      body: JSON.stringify({ sessionId, messageId, segments }),
    });
  } catch {
    /* 落库失败不致命，不影响主流程 */
  }
}

/**
 * 能力 B-2 补（#25）：把某条消息的「本轮对话总结」(结构化 TaskSummary) 落库到后端。
 * 后端 POST /api/stats/round-summary 落地 round_summaries 表；刷新后由 loadRoundSummaries 回放，
 * 解决「刷新后总结卡丢失」。
 */
export async function saveRoundSummary(
  sessionId: string,
  messageId: string,
  summary: unknown,
): Promise<void> {
  if (!sessionId || !messageId || summary == null) return;
  try {
    await fetch(`/api/stats/round-summary`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...getAuthHeaders() },
      body: JSON.stringify({ sessionId, messageId, summary }),
    });
  } catch {
    /* 落库失败不致命 */
  }
}

/**
 * 能力 B-2 补（#25）：从后端拉取某会话的历史「本轮对话总结」并回放。
 * 后端 GET /api/stats/round-summary 返回 { summaries: { [messageId]: TaskSummary } }。
 */
export async function loadRoundSummaries(sessionId: string): Promise<Record<string, unknown>> {
  if (!sessionId) return {};
  try {
    const res = await fetch(
      `/api/stats/round-summary?sessionId=${encodeURIComponent(sessionId)}`,
      { headers: { ...getAuthHeaders() } },
    );
    if (res.ok) {
      const data = await res.json();
      if (data && data.summaries && typeof data.summaries === "object") {
        return data.summaries as Record<string, unknown>;
      }
    }
  } catch {
    /* 网络异常不致命，实时 WS 仍会补充 */
  }
  return {};
}
