import type { LLMProvider, Message, TaskIntent } from '../index';

export class IntentAnalyzer {
  private provider: LLMProvider;

  constructor(provider: LLMProvider) {
    this.provider = provider;
  }

  async analyze(message: string, contextMessages?: Message[]): Promise<TaskIntent> {
    const contextText = contextMessages
      ? contextMessages
          .filter((m) => m.role === 'user' || m.role === 'assistant')
          .slice(-4)
          .map((m) => `${m.role}: ${typeof m.content === 'string' ? m.content.slice(0, 200) : ''}`)
          .join('\n')
      : '无';

    const prompt = `分析以下用户请求，按JSON格式输出（仅输出JSON，不要其他内容）:
{
  "goal": "一句话描述目标",
  "scope": {
    "files": ["涉及的文件路径"],
    "operations": ["操作类型: read/write/delete/search/run/install"],
    "riskLevel": "low/medium/high"
  },
  "constraints": ["约束条件"],
  "missingInfo": ["缺少的信息，用户未明确提供"]
}

历史上下文:
${contextText}

用户请求: ${message}`;

    try {
      const messages: Message[] = [{ role: 'user', content: prompt }];
      let content = '';

      for await (const chunk of this.provider.chat(messages, { model: '' })) {
        if (chunk.content) content += chunk.content;
      }

      const jsonMatch = content.match(/\{[\s\S]*\}/);
      if (jsonMatch) {
        const parsed = JSON.parse(jsonMatch[0]);
        return {
          goal: parsed.goal || message,
          scope: {
            files: parsed.scope?.files || [],
            operations: parsed.scope?.operations || [],
            riskLevel: parsed.scope?.riskLevel || 'medium',
          },
          constraints: parsed.constraints || [],
          missingInfo: parsed.missingInfo || [],
        };
      }
    } catch { /* fall through to fallback */ }

    return this.fallbackIntent(message);
  }

  async refineWithFeedback(
    intent: TaskIntent,
    userFeedback: string
  ): Promise<TaskIntent> {
    const prompt = `基于用户反馈补充修改任务意图。

原始意图: ${JSON.stringify(intent, null, 2)}
用户反馈: ${userFeedback}

以JSON输出更新后的意图（仅输出JSON）:`;

    try {
      const messages: Message[] = [{ role: 'user', content: prompt }];
      let content = '';
      for await (const chunk of this.provider.chat(messages, { model: '' })) {
        if (chunk.content) content += chunk.content;
      }
      const jsonMatch = content.match(/\{[\s\S]*\}/);
      if (jsonMatch) {
        const parsed = JSON.parse(jsonMatch[0]);
        return {
          ...intent,
          goal: parsed.goal || intent.goal,
          scope: { ...intent.scope, ...parsed.scope },
          constraints: parsed.constraints || intent.constraints,
          missingInfo: parsed.missingInfo || intent.missingInfo,
        };
      }
    } catch { /* fall through */ }

    return intent;
  }

  private fallbackIntent(message: string): TaskIntent {
    const operations: string[] = [];
    const lower = message.toLowerCase();
    if (lower.includes('创建') || lower.includes('新建') || lower.includes('生成') || lower.includes('create') || lower.includes('new') || lower.includes('write')) operations.push('write');
    if (lower.includes('读取') || lower.includes('查看') || lower.includes('read') || lower.includes('cat') || lower.includes('show')) operations.push('read');
    if (lower.includes('删除') || lower.includes('移除') || lower.includes('delete') || lower.includes('remove') || lower.includes('rm')) operations.push('delete');
    if (lower.includes('运行') || lower.includes('执行') || lower.includes('启动') || lower.includes('run') || lower.includes('start') || lower.includes('build')) operations.push('run');
    if (lower.includes('搜索') || lower.includes('查找') || lower.includes('find') || lower.includes('search') || lower.includes('grep')) operations.push('search');

    return {
      goal: message,
      scope: {
        files: [],
        operations: operations.length > 0 ? operations : ['read', 'write'],
        riskLevel: operations.includes('delete') ? 'high' : 'medium',
      },
      constraints: [],
      missingInfo: [],
    };
  }
}
