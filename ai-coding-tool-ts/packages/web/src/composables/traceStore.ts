/**
 * 能力 B：Agent 循环轨迹的本地缓冲（TracePanel 数据源）。
 *
 * 后端经 WebSocket 下发 `trace` 事件（四类 kind：context / llm_request / llm_response / tool），
 * 由 useAgent 转发到此处；TracePanel 按当前会话订阅对应数组做实时渲染与回放。
 * 按 sessionId 分桶，保留最近 MAX_PER_SESSION 条，避免无限增长。
 */
import { reactive } from "vue";
import type { TraceEntry } from "@ai-tool/core";
import { getAuthHeaders } from "../api/auth";

/** 各会话的轨迹缓冲，按 sessionId 分桶 */
export const traceBySession = reactive<Record<string, TraceEntry[]>>({});

const MAX_PER_SESSION = 2000;

/** 追加一条轨迹（由 useAgent 在收到 trace 事件时调用）。 */
export function pushTrace(entry: TraceEntry): void {
  if (!entry || !entry.sessionId) return;
  const arr = traceBySession[entry.sessionId] || (traceBySession[entry.sessionId] = []);
  arr.push(entry);
  if (arr.length > MAX_PER_SESSION) {
    arr.splice(0, arr.length - MAX_PER_SESSION);
  }
}

/** 读取某会话的全部轨迹（按到达顺序）。 */
export function getTraces(sessionId: string): TraceEntry[] {
  return traceBySession[sessionId] || [];
}

/**
 * 从后端拉取某会话的历史轨迹并写入本地缓冲（切换会话回放，§7.2）。
 * 后端 GET /api/stats/trace?sessionId= 返回 { entries }；这里整体替换该会话缓冲，
 * 之后的实时 WS trace 继续 pushTrace 追加，互不冲突。
 */
export async function loadTrace(sessionId: string): Promise<void> {
  if (!sessionId) return;
  try {
    // 取最近 1000 条（后端按 ts 升序返回，limit 上限 1000），避免只拉最旧 200 导致轮次断层（设计文档 Issue A-4）
    const res = await fetch(`/api/stats/trace?sessionId=${encodeURIComponent(sessionId)}&limit=1000`, {
      headers: { ...getAuthHeaders() },
    });
    if (res.ok) {
      const data = await res.json();
      const incoming: TraceEntry[] = Array.isArray(data.entries) ? data.entries : [];
      const existing = traceBySession[sessionId] || [];
      // 按 id 去重合并：实时 WS 已到达（可能更新的）优先保留，历史回放旧副本不覆盖
      const byId = new Map<string, TraceEntry>();
      for (const e of existing) if (e.id) byId.set(e.id, e);
      for (const e of incoming) if (e.id && !byId.has(e.id)) byId.set(e.id, e);
      // 升序排列（按 ts）保证「按轮次升序」；超过上限则裁剪最旧部分，保留最近 N 条
      const merged = Array.from(byId.values()).sort((a, b) => (a.ts || "").localeCompare(b.ts || ""));
      if (merged.length > MAX_PER_SESSION) merged.splice(0, merged.length - MAX_PER_SESSION);
      traceBySession[sessionId] = merged;
    }
  } catch {
    // 网络异常不致命，实时 WS 仍会补充
  }
}

/** 切换会话时清空指定会话的轨迹（不传 sessionId 则清空全部）。 */
export function clearTrace(sessionId?: string): void {
  if (!sessionId) {
    for (const k of Object.keys(traceBySession)) delete traceBySession[k];
  } else if (traceBySession[sessionId]) {
    delete traceBySession[sessionId];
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
