/**
 * 话题提示词构建模块
 *
 * 会话记忆（context 子模块）中用 LLM 完成「话题命名」与「话题摘要」两件事。
 * 本模块把对应的两条提示词单独抽离，便于统一维护与调参：
 *
 * - buildTopicNamePrompt：为新话题生成 5 字以内的简短中文名称。
 * - buildTopicSummaryPrompt：为话题生成 200 字以内的中文摘要（含关键事实）。
 *
 * 截断（名称 200 字、摘要 500 字）在提示词构建阶段完成，调用方无需关心。
 */

/**
 * 构建「话题命名」提示词。
 *
 * 要求 LLM 仅输出一个 5 字以内的简短中文名称，用于话题列表展示。
 *
 * @param firstMessage 话题首条消息（内部截断前 200 字用于提炼名称）
 * @returns 完整提示词
 */
export function buildTopicNamePrompt(firstMessage: string): string {
  // 产出话题列表展示用的简短中文名
  return `为以下对话起一个5字以内的简短中文名称，仅输出名称: "${firstMessage.slice(0, 200)}"`;
}

/**
 * 构建「话题摘要」提示词。
 *
 * 基于话题名称、最新一轮 user/assistant 内容与已有关键事实，生成 200 字中文摘要。
 * 用户消息与助手回复在构建阶段截断至前 500 字，控制 token 体积。
 *
 * @param threadName 话题名称
 * @param userMessage 用户最新消息
 * @param assistantMessage 助手回复
 * @param factContent 已有关键事实（由 ThreadManager 分号拼接，无则空串）
 * @returns 完整提示词
 */
export function buildTopicSummaryPrompt(params: {
  threadName: string;
  userMessage: string;
  assistantMessage: string;
  factContent: string;
}): string {
  const { threadName, userMessage, assistantMessage, factContent } = params;
  return `为以下对话话题生成200字中文摘要:
话题: ${threadName}
用户最新消息: ${userMessage.slice(0, 500)}
助手回复: ${assistantMessage.slice(0, 500)}
已有关键事实: ${factContent || "无"}

仅输出摘要内容，不要其他:`;
}
