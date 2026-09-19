/**
 * 意图分析提示词构建模块
 *
 * 意图分析器（IntentAnalyzer）将用户的自然语言请求解析为结构化任务意图（TaskIntent）。
 * 本模块把其中的两条 LLM 提示词单独抽离，便于审阅、调参与多语种扩展：
 *
 * - buildIntentExtractPrompt：首次抽取任务意图（goal/scope/complexity/约束/缺失信息）。
 * - buildIntentRefinePrompt：结合用户反馈，在原始意图基础上微调与合并。
 *
 * 提示词中的插值变量（上下文、用户请求、原始意图、反馈）均通过函数参数传入，
 * 保持类型安全，避免散落在业务代码里拼接模板字符串。
 */

/**
 * 构建「意图抽取」提示词。
 *
 * 引导 LLM 按固定 JSON Schema 输出目标 / 范围 / 复杂度 / 是否需要计划 / 约束 / 缺失信息，
 * 并基于最近上下文（取最近 4 条 user/assistant，已截断）与当前请求拼接。
 *
 * @param message 用户请求文本
 * @param contextText 历史上下文文本（已格式化为 `role: content` 行，不足时传 "无"）
 * @returns 完整提示词
 */
export function buildIntentExtractPrompt(message: string, contextText: string): string {
  // 输出由 IntentAnalyzer 经正则抽取 JSON 解析为 TaskIntent
  return `分析以下用户请求，按JSON格式输出（仅输出JSON，不要其他内容）:
{
  "goal": "一句话描述目标",
  "scope": {
    "files": ["涉及的文件路径"],
    "operations": ["操作类型: read/write/delete/search/run/install"],
    "riskLevel": "low/medium/high"
  },
  "complexity": "simple/moderate/complex（任务复杂度，simple=单步可直接完成；moderate=几步；complex=多步需规划）",
  "requiresPlan": true/false（**由你判断该请求是「多步任务」还是「单步/问答」——这是系统决定「先拆步骤还是直接出结果」的唯一依据**：
    - 多步任务（要真正落地、需完成多个环节才能达成目标，例："创建/搭建一个 react 项目""搭个后台管理系统""实现某功能并跑通""改造现有模块"）→ 填 true。系统会据此**先拆出具体步骤**再执行；
    - 单步动作或纯问答（只回答概念/闲聊、只读一个文件、只查一条状态、只做一次简单操作）→ 填 false。系统会**直接给出结果**，不拆步骤。
    判定以「用户最终想要什么」为准，不要被措辞里个别动词带偏；宁可为真正的多步任务多规划一步，也不要把简单问答过度拆解。
    注意与 complexity 保持一致：complex / 多步 moderate → true；simple → false。）,
  "constraints": ["约束条件"],
  "missingInfo": ["缺少的信息，用户未明确提供"]
}

历史上下文:
${contextText}

用户请求: ${message}`;
}

/**
 * 构建「意图微调」提示词。
 *
 * 结合用户反馈，在原始意图基础上合并 / 补充 scope 与约束。
 * 原始意图会被序列化为排版后的 JSON 附在提示词中。
 *
 * @param intent 原始任务意图（TaskIntent）
 * @param userFeedback 用户的补充 / 修改意见
 * @returns 完整提示词
 */
export function buildIntentRefinePrompt(intent: unknown, userFeedback: string): string {
  return `基于用户反馈补充修改任务意图。

原始意图: ${JSON.stringify(intent, null, 2)}
用户反馈: ${userFeedback}

以JSON输出更新后的意图（仅输出JSON）:`;
}
