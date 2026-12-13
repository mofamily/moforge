/**
 * Trace entry。
 *
 * 导出符号：TraceEntry。
 */
import type { LLMRequestMeta } from "../llm";

/**
 * 会话级 Agent 循环轨迹条目（能力 B，§4.1）。
 *
 * 一条记录对应一次「上下文注入 / LLM 请求 / LLM 响应 / 工具调用」。
 * `id` 全局唯一（UUID）；`sessionId` 绑定会话；`turn` 为会话内全局单调轮次（直接模式 / 计划模式子循环共用同一序列）。
 */
export interface TraceEntry {
  /** 轨迹记录 UUID */
  id: string;
  /** 绑定会话 id */
  sessionId: string;
  /** 会话内全局单调轮次（从 1），直接模式与计划模式子循环共用同一序列 */
  turn: number;
  /** 第几轮用户对话（从 1）：一次用户提问触发的一整轮 agent 循环共享同一 round；
   *  计划模式下多个步骤同属一轮。用于前端按"一轮对话"分组展示（§7.2 用户反馈 #5）。
   *  直接模式 / 计划模式均取「当前会话内 user 消息条数」作为 round。 */
  round?: number;
  /** #104：本轮唯一标识（会话内全局唯一，由 core 在每轮 run()/executePlan() 入口生成）。
   *  前端按此分组而非 `round`——同一 session 复用多轮时 `round` 会重置导致跨轮串台（#104 真 bug）。
   *  老数据无此字段时前端回退 `day#round#userQuestion` 分组键。 */
  roundId?: string;
  /** 本轮用户提问原文（随轨迹下发，供前端组头直接展示，避免回退到脱敏后的 promptPreview / 系统提示 JSON） */
  userQuestion?: string;
  /** 计划模式下所属步骤 id；直接模式为 null */
  stepId?: string | null;
  /** 轨迹种类 */
  kind: "context" | "llm_request" | "llm_response" | "tool" | "interrupt";
  /** ISO8601 时间戳 */
  ts: string;
  /** #106：由 `ts` 派生的日期（YYYY-MM-DD），随 entry_json 持久化落库。
   *  解决「仅前端按 ts 显示日期、刷新/跨天后变成今天」的问题——日期必须落盘，前端直接读此字段。
   *  老数据无此字段时前端回退由 `ts` 实时推算。 */
  day?: string;
  // —— context ——
  /** 系统提示词截断预览（<=2k 字，脱敏） */
  systemPromptPreview?: string;
  /** 召回记忆条数 */
  memoryCount?: number;
  /** 近期消息条数 */
  recentCount?: number;
  /** 上下文 token 拆解（取自 context_info 的 metadata.tokenBreakdown） */
  tokenBreakdown?: {
    recentMessages: number;
    memoryTurns: number;
    systemPrompt: number;
    topicSummaries: number;
    currentMessage: number;
    total: number;
  };
  // —— llm_request ——
  /** 模型标识 */
  model?: string;
  /** 工具数量 */
  toolsCount?: number;
  /** 发给模型的 messages 截断预览（脱敏） */
  promptPreview?: string;
  /** 本次请求的 HTTP 元数据（method/url/headers/body，Q6b 修复：此前仅展示脱敏 messages 块，无法区分 header/body 与 method/url） */
  requestMeta?: LLMRequestMeta;
  // —— llm_response ——
  /** 结束原因：stop / tool_calls / length ... */
  finishReason?: string;
  /** 工具调用条数 */
  toolCallsCount?: number;
  /** 模型原文截断预览（脱敏） */
  completionPreview?: string;
  /** 本次调用的 token 用量（层1 单次，§4.4） */
  tokenUsage?: {
    /** 输入（提示）token */
    prompt: number;
    /** 输出（补全）token */
    completion: number;
    /** 合计 = prompt + completion */
    total: number;
    /** 缓存命中（prompt cache read）token 数，Provider 未返回则为 0 */
    cache?: number;
    /** true 表示 Provider 未回传真实 usage，此处为「字符估算」（≈4 字符/token），供 UI 标注区分 */
    estimated?: boolean;
  };
  /** #287：LLM 响应顶层元数据（OpenAI id/model/created）；Provider 不回传时缺省 */
  responseMeta?: { id?: string; model?: string; created?: number };
  /** LLM 调用失败时的错误原文（脱敏）；仅 finishReason="error" 时出现（§能力B：失败调用也要留痕，避免右栏只有请求没有响应） */
  error?: string;
  // —— tool ——
  /** 工具名 */
  toolName?: string;
  /** #103：工具分类名（如「命令」「文件」「Git」），由 core 按 toolName 查 TOOL_META 填充后随 trace 下发 */
  toolCategory?: string;
  /** #103：动作描述（如「执行 Shell 命令」「写入文件」），解释该工具「做了什么」 */
  toolAction?: string;
  /** 入参 JSON（脱敏） */
  params?: string;
  /** 出参/错误 JSON（脱敏，截断 4k） */
  result?: string;
  /** 是否成功 */
  success?: boolean;
  /** 耗时（毫秒） */
  durationMs?: number;
  /** 完整记录 JSON（脱敏后），用于存储明细 */
  rawJson?: string;
  // —— interrupt（交互式问答步骤，对标第三方 agent 的「交互式问答」时间线节点） ——
  /** 问题文本（多条以 \n 分隔；含选项时附选项标签） */
  question?: string;
  /** 用户回答文本（多条以 \n 分隔） */
  answer?: string;
  /** 问题数 */
  total?: number;
}
