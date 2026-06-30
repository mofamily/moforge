import type { LLMProvider, TaskIntent, TaskPlan, TaskStep } from '../index';

export class TaskPlanner {
  private provider: LLMProvider;

  constructor(provider: LLMProvider) {
    this.provider = provider;
  }

  async plan(intent: TaskIntent): Promise<TaskPlan> {
    const prompt = `将以下任务分解为有序执行步骤，每个步骤包含:
- description: 步骤描述（中文）
- 安全等级: "safe"(只读操作/搜索), "caution"(写文件/执行脚本), "danger"(删除文件/系统操作)
- complexity: 预估子步骤数(1-10)
- dependencies: 依赖的步骤序号列表(从1开始)，无依赖则为空数组

任务目标: ${intent.goal}
约束条件: ${intent.constraints.join(', ') || '无'}

以JSON输出（仅输出JSON数组）:
[{
  "index": 1,
  "description": "步骤描述",
  "safety": "safe/caution/danger",
  "complexity": 3,
  "dependencies": []
}]
`;

    try {
      const messages = [{ role: 'user' as const, content: prompt }];
      let content = '';
      for await (const chunk of this.provider.chat(messages, { model: '' })) {
        if (chunk.content) content += chunk.content;
      }

      const jsonMatch = content.match(/\[[\s\S]*\]/);
      if (jsonMatch) {
        const parsed = JSON.parse(jsonMatch[0]);
        const steps: TaskStep[] = (parsed as any[]).map((s, idx) => ({
          id: crypto.randomUUID(),
          index: s.index ?? idx + 1,
          description: s.description || `步骤 ${idx + 1}`,
          safety: {
            level: this.normalizeSafety(s.safety || s.safetyLevel),
          },
          complexity: Math.min(Math.max(s.complexity || 3, 1), 10),
          dependencies: s.dependencies || [],
          status: 'pending' as const,
          requiresConfirm: false,
        }));

        return {
          id: crypto.randomUUID(),
          steps,
          totalComplexity: steps.reduce((sum, s) => sum + s.complexity, 0),
          estimatedDuration: `${steps.length * 5}s`,
        };
      }
    } catch { /* fall through */ }

    return this.fallbackPlan(intent);
  }

  async modifyPlan(plan: TaskPlan, userChanges: string): Promise<TaskPlan> {
    const currentSteps = plan.steps
      .map((s) => `${s.index}. [${s.safety.level}] ${s.description}`)
      .join('\n');

    const prompt = `修改以下任务计划。修改要求: ${userChanges}

当前计划:
${currentSteps}

以JSON数组输出新计划（仅输出JSON）:
[{
  "index": 1,
  "description": "步骤描述",
  "safety": "safe/caution/danger",
  "complexity": 3,
  "dependencies": []
}]`;

    try {
      const messages = [{ role: 'user' as const, content: prompt }];
      let content = '';
      for await (const chunk of this.provider.chat(messages, { model: '' })) {
        if (chunk.content) content += chunk.content;
      }

      const jsonMatch = content.match(/\[[\s\S]*\]/);
      if (jsonMatch) {
        const parsed = JSON.parse(jsonMatch[0]);
        const steps: TaskStep[] = (parsed as any[]).map((s, idx) => ({
          id: crypto.randomUUID(),
          index: s.index ?? idx + 1,
          description: s.description || `步骤 ${idx + 1}`,
          safety: {
            level: this.normalizeSafety(s.safety || s.safetyLevel),
          },
          complexity: Math.min(Math.max(s.complexity || 3, 1), 10),
          dependencies: s.dependencies || [],
          status: 'pending' as const,
          requiresConfirm: false,
        }));

        return {
          id: plan.id,
          steps,
          totalComplexity: steps.reduce((sum, s) => sum + s.complexity, 0),
          estimatedDuration: `${steps.length * 5}s`,
        };
      }
    } catch { /* fall through */ }

    return plan;
  }

  private normalizeSafety(s: string): 'safe' | 'caution' | 'danger' {
    const lower = (s || '').toLowerCase();
    if (lower.includes('danger') || lower.includes('危险')) return 'danger';
    if (lower.includes('caution') || lower.includes('注意') || lower.includes('write') || lower.includes('modify')) return 'caution';
    return 'safe';
  }

  private fallbackPlan(intent: TaskIntent): TaskPlan {
    const description = `执行: ${intent.goal.slice(0, 100)}`;
    const safety = intent.scope.riskLevel === 'high' ? 'danger' as const
      : intent.scope.riskLevel === 'medium' ? 'caution' as const
      : 'safe' as const;

    return {
      id: crypto.randomUUID(),
      steps: [{
        id: crypto.randomUUID(),
        index: 1,
        description,
        safety: { level: safety },
        complexity: 3,
        dependencies: [],
        status: 'pending',
        requiresConfirm: false,
      }],
      totalComplexity: 3,
      estimatedDuration: '5s',
    };
  }
}
