import type { LLMProvider, TaskIntent, TaskPlan, TaskStep } from '../index';

/**
 * 任务规划器 — 将任务意图分解为有序、可执行的步骤计划（TaskPlan）。
 *
 * 优先用 LLM 输出步骤 JSON（安全等级/复杂度/依赖）；失败时回退为单步计划。
 */
export class TaskPlanner {
  /** LLM Provider，用于步骤分解 */
  private provider: LLMProvider;

  constructor(provider: LLMProvider) {
    this.provider = provider;
  }

  /**
   * 根据意图生成执行计划：分解步骤、标注安全等级与复杂度、建立依赖。
   *
   * 失败安全：LLM 异常或解析失败时回退为单步计划。
   *
   * @param intent 任务意图
   * @returns 任务计划（含步骤、总复杂度、预估耗时）
   */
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
          // 复杂度裁剪到 1-10 区间，缺失时默认 3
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

  /**
   * 按用户变更要求修改现有计划，重新生成步骤。
   *
   * @param plan 原计划
   * @param userChanges 用户的修改说明
   * @returns 新计划（LLM 失败时返回原计划）
   */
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
          // 复杂度裁剪到 1-10 区间，缺失时默认 3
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

  /**
   * 将任意安全描述归一为 safe/caution/danger 三级。
   *
   * @param s 原始安全标识（可能含中英文关键词）
   * @returns 归一后的安全等级
   */
  private normalizeSafety(s: string): 'safe' | 'caution' | 'danger' {
    const lower = (s || '').toLowerCase();
    if (lower.includes('danger') || lower.includes('危险')) return 'danger';
    // 含 caution/注意/write/modify 视为需谨慎
    if (lower.includes('caution') || lower.includes('注意') || lower.includes('write') || lower.includes('modify')) return 'caution';
    return 'safe';
  }

  /**
   * LLM 不可用时的兜底计划：将意图直接作为单步执行。
   *
   * @param intent 任务意图
   * @returns 仅含一个步骤的任务计划
   */
  private fallbackPlan(intent: TaskIntent): TaskPlan {
    const description = `执行: ${intent.goal.slice(0, 100)}`;
    // 风险等级直接映射为步骤安全等级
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
