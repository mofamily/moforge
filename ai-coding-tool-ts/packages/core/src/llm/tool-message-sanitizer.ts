/**
 * 工具调用消息协议修复（根治孤儿 tool 消息 / 悬空 tool_calls）。
 *
 * 导出符号：sanitizeToolConversation。
 */
import type { Message } from "../types";

/**
 * 统一兜底工具调用往返协议的合法性，杜绝 Kimi / DeepSeek 等严格模型返回 400。
 *
 * OpenAI 兼容协议要求：
 *  - 每条 role:"tool" 消息的 `tool_call_id` 必须能在前序某条 assistant 消息的
 *    `tool_calls` 中找到对应项（否则为孤儿消息，严格模型直接拒绝）；
 *  - 反之 assistant 若带 `tool_calls`，每个调用也必须存在对应的 tool 结果
 *    （否则为悬空调用，同样会被拒绝）。
 *
 * 上下文预算裁剪（trimMessages）会在 assistant(tool_calls) 与其 tool 结果的交界处切断，
 * 落库 / 重载后也可能残留非法历史。本函数在两处统一修复：
 *  1) 剔除孤儿 tool 消息（其 tool_call_id 在前序已保留 assistant 中找不到）；
 *  2) 删除 assistant 中找不到对应工具结果的 tool_calls（避免「有调用无结果」）；
 *  3) 为每条 tool 消息补上 `name`（取自对应 tool_call 的 function.name）。
 *
 * @param messages 待发送 / 待落库的消息序列（按时间正序）
 * @returns 协议合法的消息序列
 */
export function sanitizeToolConversation(messages: Message[]): Message[] {
  const produced = new Set<string>();
  const kept: Message[] = [];

  // 第一遍：按正常顺序扫描，仅保留「其 tool_call_id 已被前序 assistant 声明」的 tool 消息，
  // 其余视为孤儿丢弃。
  for (const m of messages) {
    if (m.role === "assistant" && m.tool_calls && m.tool_calls.length > 0) {
      for (const tc of m.tool_calls) produced.add(tc.id);
      kept.push(m);
    } else if (m.role === "tool") {
      if (m.tool_call_id && produced.has(m.tool_call_id)) {
        kept.push(m);
      }
      // else: 孤儿 tool 消息，丢弃
    } else {
      kept.push(m);
    }
  }

  // 第二遍：解析已保留 tool 消息的 id 与名称映射，修剪 assistant 中悬空的 tool_calls，
  // 并为 tool 消息补 name。
  const resolved = new Set<string>();
  const nameByCall = new Map<string, string>();
  for (const m of kept) {
    if (m.role === "assistant" && m.tool_calls && m.tool_calls.length > 0) {
      for (const tc of m.tool_calls) {
        const fnName = tc.function?.name;
        if (fnName) nameByCall.set(tc.id, fnName);
      }
    } else if (m.role === "tool" && m.tool_call_id) {
      resolved.add(m.tool_call_id);
    }
  }

  const out: Message[] = [];
  for (const m of kept) {
    if (m.role === "assistant" && m.tool_calls && m.tool_calls.length > 0) {
      const resolvedCalls = m.tool_calls.filter((tc) => resolved.has(tc.id));
      if (resolvedCalls.length === 0) {
        // 全部结果丢失：转为普通 assistant（剥离 tool_calls），避免协议违规；
        // 若同时无正文则整条丢弃，防止出现空 assistant。
        const { tool_calls, ...rest } = m;
        if (rest.content && String(rest.content).trim().length > 0) out.push(rest as Message);
      } else {
        out.push({ ...m, tool_calls: resolvedCalls });
      }
    } else if (m.role === "tool" && m.tool_call_id) {
      const name = nameByCall.get(m.tool_call_id);
      out.push(name && !m.name ? { ...m, name } : m);
    } else {
      out.push(m);
    }
  }
  return out;
}
