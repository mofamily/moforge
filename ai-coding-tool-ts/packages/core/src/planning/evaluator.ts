import type { LLMProvider, ExecutionResult, TaskIntent } from '../index';

export class Evaluator {
  private provider: LLMProvider;
  private maxAutoIterations: number;
  private autoSuggestEnabled: boolean;

  constructor(
    provider: LLMProvider,
    config: { maxAutoIterations?: number; autoSuggestEnabled?: boolean }
  ) {
    this.provider = provider;
    this.maxAutoIterations = config.maxAutoIterations ?? 3;
    this.autoSuggestEnabled = config.autoSuggestEnabled ?? true;
  }

  async evaluate(
    result: ExecutionResult,
    intent: TaskIntent,
    iterationCount: number
  ): Promise<{
    goalAchieved: boolean;
    suggestions: string[];
    shouldAutoContinue: boolean;
  }> {
    const stepsSummary = result.steps
      .map((s) => `  ${s.index}. [${s.status}] ${s.description}`)
      .join('\n');

    const prompt = `判断以下任务执行结果是否达到目标。

原始目标: ${intent.goal}
执行统计: 成功 ${result.summary.succeeded} 步, 失败 ${result.summary.failed} 步, 跳过 ${result.summary.skipped} 步
步骤清单:
${stepsSummary}

以JSON输出（仅输出JSON）:
{
  "goalAchieved": true/false,
  "suggestions": ["如有未完成部分，建议下一步操作"]
}
`;

    try {
      const messages = [{ role: 'user' as const, content: prompt }];
      let content = '';
      for await (const chunk of this.provider.chat(messages, { model: '' })) {
        if (chunk.content) content += chunk.content;
      }

      const jsonMatch = content.match(/\{[\s\S]*\}/);
      if (jsonMatch) {
        const parsed = JSON.parse(jsonMatch[0]);
        const goalAchieved = parsed.goalAchieved ?? result.goalAchieved;
        const suggestions = parsed.suggestions || [];

        const shouldAutoContinue =
          !goalAchieved &&
          suggestions.length > 0 &&
          iterationCount < this.maxAutoIterations &&
          this.autoSuggestEnabled;

        return { goalAchieved, suggestions, shouldAutoContinue };
      }
    } catch { /* fall through */ }

    return {
      goalAchieved: result.goalAchieved,
      suggestions: [],
      shouldAutoContinue: false,
    };
  }
}
