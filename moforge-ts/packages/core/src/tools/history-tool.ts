/**
 * 历史对话检索工具（#157）
 *
 * - search_history: 按关键字检索**当前会话的远期历史对话**（近期窗口之外的轮次），
 *   返回匹配的消息轮次（角色 + 时间 + 内容摘要）。
 *
 * 设计动机（用户洞察）：LLM 请求的上下文预算有限（系统提示 + 工具定义 + 近期历史共享窗口），
 * 长会话不可能把全部历史常驻上下文。业界主流做法是「近期全量 + 远期按需检索」——
 * 本工具把「查历史」的能力交给 LLM 自己判断何时需要（与 rag_search 同思想），
 * 避免两种失败模式：历史常驻爆预算 / 完全不带历史导致「失忆」。
 */

import type { Tool } from "../types";
import type { SessionManager } from "../session/session-manager";

type HistoryHit = { id: string; role: string; content: string; created_at: string };

/**
 * 历史检索返回预算（2026-11-23 优化，替代旧的每条固定 600 字符硬截断）。
 *
 * 旧设计（每条固定 600 字符）是早期拍脑袋的阈值：不管查 1 条还是 30 条都截 600，
 * 查得少时信息不够、查得多时又可能总量爆预算。改为「总预算封顶 + 按条数动态分配」：
 * - 短消息原文不超额度 → 完整返回，零截断；
 * - 全部命中总量不超预算 → 全部完整返回；
 * - 超预算 → 按条数均分（夹在单条上下限内），短消息省下的额度再分给长消息；
 * - 总预算是硬约束：即便单条保底 MIN 也服从「预算 / 条数」，确保 n 条不超总预算。
 *
 * 2026-11-23 二次加固：字符封顶只是第一道闸。中文 token 密度远高于「4 字符/token」的粗估，
 * 固定 12000 字符在小窗口模型或上下文已较满时仍可能挤占后续请求。现在若 ToolContext 带来
 * 上下文预算快照，会再用 provider.countTokens() 对完整工具消息做 token-aware 收缩；
 * 没有快照（测试/回放/外部调用）时仍退回字符封顶，行为与上一版一致。
 *
 * 数据完整性不受影响：DB 里存的是完整原文，这里只控制「喂给 LLM 的摘要」体积。
 */
const TOOL_OUTPUT_BUDGET = 12000; // 单次工具返回正文总预算（字符），token 口径由下方二次校验兜底
const PER_HIT_MAX = 2400;         // 单条上限：防止某条超长消息独吞全部预算
const PER_HIT_MIN = 400;          // 单条保底：条数少时每条至少给这么多（服从总预算）
/** 工具消息协议开销（role / tool_call_id / 分隔标记等）预留，避免只算正文仍越界。 */
const TOOL_PROTOCOL_RESERVE_TOKENS = 512;
/** 剩余 token 低于此值就不再塞正文，只给 LLM 一条可解释的提示。 */
const MIN_TOOL_OUTPUT_TOKENS = 240;
/** token 收缩循环里正文预算的下限；再小不如直接给省略提示。 */
const MIN_CONTENT_CHARS = 160;

/** 截断提示：中性地告诉 LLM 这是摘要，可缩小检索词再查全文，避免它误以为信息到此为止。 */
const TRUNC_HINT = "…（摘要，如需全文请缩小检索词重试）";

/**
 * 按动态预算计算每条命中消息可返回的最大字符数。
 * @param lengths 各条命中消息的原文长度
 * @param totalBudget 本轮正文总字符预算（默认取全局硬上限）
 * @returns 每条的额度（Infinity 表示全部不截断）
 */
function allocateBudget(lengths: number[], totalBudget: number = TOOL_OUTPUT_BUDGET): number[] {
  const budget = Math.max(0, Math.floor(totalBudget));
  const n = lengths.length;
  if (n === 0) return [];
  if (budget <= 0) return lengths.map(() => 0);
  const totalRaw = lengths.reduce((a, b) => a + b, 0);
  if (totalRaw <= budget) return lengths.map(() => Number.POSITIVE_INFINITY);

  // 严格按条数均分值（硬约束：n * even <= 预算），MIN 仅在预算允许时生效
  const even = Math.floor(budget / n);
  const want = Math.min(PER_HIT_MAX, Math.max(PER_HIT_MIN, even));
  const base = Math.min(want, even);
  const caps = lengths.map((len) => Math.min(len, base));
  let used = caps.reduce((a, b) => a + b, 0);

  // 短消息没用完的额度，二次分配给还能吃的长消息（不超总预算、不超单条上限）
  for (;;) {
    const hungry = lengths
      .map((len, i) => (caps[i] < Math.min(len, PER_HIT_MAX) ? i : -1))
      .filter((i) => i >= 0);
    if (!hungry.length || used >= budget) break;
    const share = Math.floor((budget - used) / hungry.length);
    if (share < 1) break;
    let added = 0;
    for (const i of hungry) {
      const room = Math.min(lengths[i], PER_HIT_MAX) - caps[i];
      const add = Math.min(share, room);
      caps[i] += add;
      added += add;
    }
    if (added === 0) break;
    used += added;
  }
  return caps;
}

/** 按每条额度拼出最终工具输出（正文之外还有序号、时间、角色与分隔标记）。 */
function buildOutput(hits: HistoryHit[], caps: number[], query: string): string {
  const lines = hits.map((h, i) => {
    const content =
      h.content.length > caps[i] ? h.content.slice(0, caps[i]) + TRUNC_HINT : h.content;
    return `[${i + 1}] ${h.created_at} | ${h.role === "user" ? "用户" : "助手"}\n${content}`;
  });
  return `在历史对话中找到 ${hits.length} 条与「${query}」相关的轮次：\n\n${lines.join("\n\n---\n\n")}`;
}

/** 估算正文之外的固定开销，先从字符硬预算里扣掉，避免 30 条时标题/分隔标记额外涨几千字符。 */
function estimateOverheadChars(hits: HistoryHit[], query: string): number {
  const header = `在历史对话中找到 ${hits.length} 条与「${query}」相关的轮次：\n\n`.length;
  const idxWidth = Math.max(1, String(hits.length).length);
  const perHit = hits.reduce(
    (sum, h) => sum + `[${idxWidth}] ${h.created_at} | ${h.role === "user" ? "用户" : "助手"}\n`.length,
    0,
  );
  const separators = Math.max(0, hits.length - 1) * "\n\n---\n\n".length;
  return header + perHit + separators;
}

/**
 * 创建历史检索工具。
 *
 * @param sessionManager 会话存储（handler 闭包持有，与 preference-tool 同模式）
 * @returns 工具数组（search_history）
 */
export function createHistoryTool(sessionManager: SessionManager): Tool[] {
  const tool: Tool = {
    definition: {
      type: "function",
      function: {
        name: "search_history",
        description:
          "按关键字检索本会话的远期历史对话（近期窗口之外的轮次），返回匹配的消息（角色/时间/内容摘要）。" +
          "适用场景：用户问「之前我们说的XX」「上次让你做的YY」「你做到哪一步了」、你需要回顾早前讨论过的决策/需求/结论时。" +
          "注意：只检索当前会话；最近几轮已在上下文中，无需重复检索。",
        parameters: {
          type: "object",
          properties: {
            query: {
              type: "string",
              description: "检索关键字（空格分隔多词，任一命中即返回；建议 2-4 个关键词，如「数据库 设计 表」）",
            },
            limit: {
              type: "number",
              description: "返回条数上限（默认 10，最大 30）",
            },
            role: {
              type: "string",
              enum: ["user", "assistant"],
              description: "可选：限定消息角色（用户提问 / 助手回复）",
            },
          },
          required: ["query"],
        },
      },
    },
    riskLevel: "safe",
    requiresApproval: false,
    handler: async (params: Record<string, unknown>, context) => {
      const query = String(params.query || "").trim();
      if (!query) return { success: false, output: "", error: "query 不能为空" };
      const limit = Math.min(Math.max(Number(params.limit) || 10, 1), 30);
      const role = params.role === "user" || params.role === "assistant" ? params.role : undefined;
      try {
        const hits = sessionManager.searchMessages(context.sessionId, query, limit, role);
        if (!hits.length) {
          return { success: true, output: `未在历史对话中找到与「${query}」匹配的轮次（仅检索本会话）。` };
        }

        // 第一道闸：字符硬预算（含标题/分隔标记开销），保证没有 token 计数能力时也有上限。
        const lengths = hits.map((h) => h.content.length);
        const hardContentBudget = Math.max(MIN_CONTENT_CHARS, TOOL_OUTPUT_BUDGET - estimateOverheadChars(hits, query));
        let caps = allocateBudget(lengths, hardContentBudget);
        let output = buildOutput(hits, caps, query);

        // 第二道闸：token-aware。用 AgentLoop 注入的「调用前上下文占用」算真实余量，
        // 余量不足时按比例收缩字符预算并重算，而不是等整条工具结果入窗后再丢弃。
        const budget = context.contextBudget;
        if (
          budget &&
          context.provider &&
          Number.isFinite(budget.maxTokens) &&
          Number.isFinite(budget.currentTokens) &&
          budget.maxTokens > 0
        ) {
          const safePromptTokens = Math.floor(budget.maxTokens * 0.85); // 与 AgentLoop 的 0.85 阈值同口径，留 15% 给输出
          const availableTokens = safePromptTokens - budget.currentTokens - TOOL_PROTOCOL_RESERVE_TOKENS;
          const model = context.model || "";

          if (availableTokens < MIN_TOOL_OUTPUT_TOKENS) {
            output =
              `在历史对话中找到 ${hits.length} 条与「${query}」相关的轮次，` +
              `但当前上下文剩余空间不足（约 ${Math.max(0, availableTokens)} token），已省略正文。` +
              `请缩小检索词或结束本轮后再查。`;
          } else {
            let charBudget = hardContentBudget;
            let measuredTokens = Number.POSITIVE_INFINITY;
            for (let attempt = 0; attempt < 6; attempt++) {
              caps = allocateBudget(lengths, charBudget);
              output = buildOutput(hits, caps, query);
              try {
                measuredTokens = await context.provider.countTokens(
                  [{ role: "tool", content: output }],
                  model,
                );
              } catch {
                break; // 计数失败不阻断检索，退回字符硬预算结果
              }
              if (!Number.isFinite(measuredTokens) || measuredTokens <= availableTokens) break;
              const ratio = Math.max(0.08, (availableTokens / measuredTokens) * 0.92);
              const next = Math.max(MIN_CONTENT_CHARS, Math.floor(charBudget * ratio));
              if (next >= charBudget) break;
              charBudget = next;
            }

            // 极端情况下（单条标题就超余量）退化为极简索引，避免工具结果本身把窗口顶穿。
            if (Number.isFinite(measuredTokens) && measuredTokens > availableTokens) {
              try {
                const brief =
                  `在历史对话中找到 ${hits.length} 条与「${query}」相关的轮次，` +
                  `但当前上下文空间不足，已省略正文。请缩小检索词重试。`;
                const briefTokens = await context.provider.countTokens(
                  [{ role: "tool", content: brief }],
                  model,
                );
                if (!Number.isFinite(briefTokens) || briefTokens <= availableTokens) output = brief;
              } catch {
                /* 保留上一轮输出，不让计数失败破坏检索 */
              }
            }
          }
        }

        return { success: true, output };
      } catch (e) {
        return { success: false, output: "", error: e instanceof Error ? e.message : String(e) };
      }
    },
  };
  return [tool];
}
