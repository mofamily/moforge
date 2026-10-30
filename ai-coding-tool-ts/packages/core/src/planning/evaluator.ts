/**
 * Evaluator。
 *
 * 导出符号：Evaluator。
 */
import type { LLMProvider, ExecutionResult, TaskIntent } from "../types";
import { buildEvaluatePrompt } from "../prompts/planning-prompt";

/**
 * 执行评估器 — 借助 LLM 判定任务目标是否达成，并给出下一步建议。
 *
 * 当目标未达成且有可行建议时，可在迭代次数上限内触发自动续做。
 */
export class Evaluator {
  /** LLM Provider，用于目标达成判定 */
  private provider: LLMProvider;
  /** 允许的最大自动续做迭代次数，默认 3 */
  private maxAutoIterations: number;
  /** 是否启用自动续做建议，默认 true */
  private autoSuggestEnabled: boolean;

  /**
   * @param provider LLM Provider
   * @param config.maxAutoIterations 最大自动续做次数，默认 3
   * @param config.autoSuggestEnabled 是否允许自动续做，默认 true
   */
  constructor(
    provider: LLMProvider,
    config: { maxAutoIterations?: number; autoSuggestEnabled?: boolean },
  ) {
    this.provider = provider;
    this.maxAutoIterations = config.maxAutoIterations ?? 3;
    this.autoSuggestEnabled = config.autoSuggestEnabled ?? true;
  }

  /**
   * 评估一轮执行结果是否达成目标，并产出续做建议。
   *
   * 失败安全：LLM 解析异常时回退为「以 result.goalAchieved 为准、不续做」。
   *
   * @param result 本轮执行结果
   * @param intent 原始任务意图（含目标）
   * @param iterationCount 当前已执行的迭代次数
   * @returns 目标是否达成、建议列表、是否自动续做
   */
  async evaluate(
    result: ExecutionResult,
    intent: TaskIntent,
    iterationCount: number,
  ): Promise<{
    goalAchieved: boolean;
    suggestions: string[];
    shouldAutoContinue: boolean;
  }> {
    const prompt = buildEvaluatePrompt(intent, result);

    try {
      const messages = [{ role: "user" as const, content: prompt }];
      let content = "";
      for await (const chunk of this.provider.chat(messages, { model: "" })) {
        // 空 model 表示使用 Provider 默认模型
        if (chunk.content) content += chunk.content;
      }

      const jsonMatch = content.match(/\{[\s\S]*\}/);
      if (jsonMatch) {
        const parsed = JSON.parse(jsonMatch[0]);
        const goalAchieved = parsed.goalAchieved ?? result.goalAchieved;
        const suggestions = parsed.suggestions || [];

        // 自动续做条件：未达成 + 有建议 + 未超迭代上限 + 已启用
        const shouldAutoContinue =
          !goalAchieved &&
          suggestions.length > 0 &&
          iterationCount < this.maxAutoIterations &&
          this.autoSuggestEnabled;

        return { goalAchieved, suggestions, shouldAutoContinue };
      }
    } catch {
      /* fall through */
    }

    return {
      goalAchieved: result.goalAchieved,
      suggestions: [],
      shouldAutoContinue: false,
    };
  }
}
