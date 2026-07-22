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
    const prompt = `将以下任务分解为有序执行步骤（支持多级嵌套拆分）。每个步骤包含:
- description: 步骤描述（中文）
- 安全等级: "safe"(只读操作/搜索), "caution"(写文件/执行脚本), "danger"(删除文件/系统操作)
- complexity: 预估子步骤数(1-10)
- dependencies: 依赖的步骤序号列表(从1开始)，无依赖则为空数组
- subSteps（可选）: 若该步骤可继续细分为子步骤，给出嵌套数组（结构与顶层步骤一致，可再嵌套 subSteps）

任务目标: ${intent.goal}
约束条件: ${intent.constraints.join(', ') || '无'}

以JSON输出（仅输出JSON数组）:
[{
  "index": 1,
  "description": "步骤描述",
  "safety": "safe/caution/danger",
  "complexity": 3,
  "dependencies": [],
  "subSteps": []
}]
`;

    try {
      const messages = [{ role: 'user' as const, content: prompt }];
      let content = '';
      let reasoning = '';
      for await (const chunk of this.provider.chat(messages, { model: '' })) {
        if (chunk.content) content += chunk.content;
        // 捕获规划推理（G1 深度思考）：o1/R1/QwQ 等 Provider 先吐 reasoning_content，零额外成本复用
        if (chunk.reasoning_content) reasoning += chunk.reasoning_content;
      }

      const jsonMatch = content.match(/\[[\s\S]*\]/);
      if (jsonMatch) {
        const parsed = JSON.parse(jsonMatch[0]);
        // 递归展开嵌套步骤，分配全局扁平 index + depth/path/parentStepId
        const steps = this.flattenSteps(parsed);
        if (steps.length > 0) {
          return {
            id: crypto.randomUUID(),
            steps,
            totalComplexity: steps.reduce((sum, s) => sum + s.complexity, 0),
            estimatedDuration: `${steps.length * 5}s`,
            reasoning: reasoning.trim() || undefined,
          };
        }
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

    const prompt = `修改以下任务计划（允许嵌套 subSteps）。修改要求: ${userChanges}

当前计划:
${currentSteps}

以JSON数组输出新计划（仅输出JSON）:
[{
  "index": 1,
  "description": "步骤描述",
  "safety": "safe/caution/danger",
  "complexity": 3,
  "dependencies": [],
  "subSteps": []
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
        const steps = this.flattenSteps(parsed);
        if (steps.length > 0) {
          return {
            id: plan.id,
            steps,
            totalComplexity: steps.reduce((sum, s) => sum + s.complexity, 0),
            estimatedDuration: `${steps.length * 5}s`,
          };
        }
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
   * 递归展开嵌套步骤数组，分配全局扁平 index 与 depth/path/parentStepId。
   *
   * LLM 可能返回带 subSteps/children/steps 的多级结构；这里将其拍平为
   * 一维 TaskStep[]（每个步骤携带层级元数据），既满足 AgentLoop 的扁平顺序执行，
   * 又能在 UI/回放时按 parentStepId 重新组装成树（见 session-manager.getTaskStepsTree）。
   *
   * @param parsed LLM 解析出的原始步骤数组（可能含嵌套）
   * @returns 扁平化、带嵌套元数据的 TaskStep[]
   */
  private flattenSteps(parsed: any[]): TaskStep[] {
    const all: TaskStep[] = [];
    let counter = 0;
    const walk = (items: any[], depth: number, parentPath: string, parentId: string | null) => {
      (items || []).forEach((item, i) => {
        counter += 1;
        const path = parentPath ? `${parentPath}.${i + 1}` : `${i + 1}`;
        const id = crypto.randomUUID();
        all.push({
          id,
          index: counter,
          description: item.description || `步骤 ${counter}`,
          safety: { level: this.normalizeSafety(item.safety || item.safetyLevel) },
          complexity: Math.min(Math.max(item.complexity || 3, 1), 10),
          dependencies: item.dependencies || [],
          status: 'pending',
          requiresConfirm: false,
          parentStepId: parentId ?? undefined,
          depth,
          path,
        });
        const children = item.subSteps || item.children || item.steps;
        if (Array.isArray(children) && children.length > 0) {
          walk(children, depth + 1, path, id);
        }
      });
    };
    walk(parsed, 0, '', null);
    return all;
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
        parentStepId: undefined,
        depth: 0,
        path: '1',
      }],
      totalComplexity: 3,
      estimatedDuration: '5s',
    };
  }
}
