/**
 * 工具调用消息协议修复（根治孤儿 tool 消息 / 悬空 tool_calls / 顺序倒置 / 重复 push）。
 *
 * 导出符号：sanitizeToolConversation。
 */
import type { Message } from "../types";

/**
 * 统一兜底工具调用往返协议的合法性，杜绝 Kimi / DeepSeek / 严格网关返回 400
 * （"every tool_call_id in an assistant message must be answered by a following tool message"）。
 *
 * OpenAI 兼容协议要求：
 *  - 每条 role:"tool" 消息的 `tool_call_id` 必须能在前序某条 assistant 消息的
 *    `tool_calls` 中找到对应项（否则为孤儿消息，严格模型直接拒绝）；
 *  - 反之 assistant 若带 `tool_calls`，每个调用也必须存在对应的 tool 结果
 *    （否则为悬空调用，同样会被拒绝）；
 *  - 严格网关还要求 tool 结果**紧跟**其 producing assistant（中间不能隔着别的消息）。
 *
 * 本函数做四件事（发送前统一执行，与 trimMessages / toOpenAIMessages 双入口共用）：
 *  1) 剔除孤儿 tool 消息（其 tool_call_id 在任何 assistant 中找不到）；
 *  2) 删除 assistant 中找不到对应工具结果的 tool_calls（悬空调用）；
 *  3) **重排**：把每条 tool 结果移动到其 producing assistant 紧后方（按 tool_calls 顺序），
 *     修复「顺序倒置」（tool 排在 assistant 之前）与「assistant 后被插入其他消息」两类违规；
 *  4) **去重**：重复 push 的 assistant(tool_calls)（调用 id 集合与上一条完全相同）与
 *     重复的 tool 消息（同 tool_call_id）只保留一份。
 *  5) 为每条 tool 消息补上 `name`（取自对应 tool_call 的 function.name）。
 *
 * @param messages 待发送 / 待落库的消息序列（按时间正序）
 * @returns 协议合法的消息序列（assistant(tool_calls) 后必紧跟其全部 tool 结果）
 */
export function sanitizeToolConversation(messages: Message[]): Message[] {
  // ---- 1. tool 结果按 id 去重收集（同 id 留第一条；重复 push 的 tool 消息天然被合并）----
  const toolById = new Map<string, Message>();
  for (const m of messages) {
    if (m.role === "tool" && m.tool_call_id) {
      if (!toolById.has(m.tool_call_id)) toolById.set(m.tool_call_id, m);
    }
  }

  // ---- 2. 重建序列：assistant(tool_calls) 紧跟其全部 tool 结果 ----
  const out: Message[] = [];
  const consumed = new Set<string>(); // 已重排到某 assistant 之后的 tool id

  // 去重锚点：上一条**输入**消息若是同签名的 assistant(tool_calls)，当前这条即为重复 push。
  // 用输入相邻性而非输出相邻性——A,A,T,T 里第二条 A 的前方输出是 tool，用输出判断会漏。
  let prevInputCallSig = "";

  for (const m of messages) {
    if (m.role === "assistant" && m.tool_calls && m.tool_calls.length > 0) {
      const resolvedCalls = m.tool_calls.filter((tc) => toolById.has(tc.id));
      const signature = resolvedCalls.map((tc) => tc.id).join("|");
      if (signature !== "" && signature === prevInputCallSig) {
        continue; // 重复 push 的 assistant(tool_calls)：跳过，其 tool 结果随后被 consumed 跳过
      }
      if (resolvedCalls.length === 0) {
        // 全部结果丢失：转为普通 assistant（剥离 tool_calls），避免协议违规；
        // 若同时无正文则整条丢弃，防止出现空 assistant。
        const { tool_calls, ...rest } = m;
        if (rest.content && String(rest.content).trim().length > 0) out.push(rest as Message);
        prevInputCallSig = "";
        continue;
      }
      prevInputCallSig = signature;
      out.push({ ...m, tool_calls: resolvedCalls });
      // tool 结果紧跟其后（按 tool_calls 顺序），并补 name
      for (const tc of resolvedCalls) {
        const tm = toolById.get(tc.id)!;
        const name = tc.function?.name;
        out.push(name && !tm.name ? { ...tm, name } : tm);
        consumed.add(tc.id);
      }
    } else if (m.role === "tool" && m.tool_call_id) {
      prevInputCallSig = ""; // tool 消息同样打断「上一条输入是同签名 assistant」的相邻性
      if (consumed.has(m.tool_call_id)) continue; // 已重排到对应 assistant 之后，跳过原位副本
      // 其 producing assistant 尚未出现（顺序倒置）：assistant 遍历到时会从 toolById 取，此处跳过原位
      // 孤儿（任何 assistant 都没有该 id）：toolById 没有 → 跳过
      continue;
    } else {
      prevInputCallSig = "";
      out.push(m);
    }
  }
  return out;
}
