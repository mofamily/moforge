/**
 * Task planner。
 *
 * 导出符号：TaskPlanner。
 */
import type { LLMProvider, TaskIntent, TaskPlan, TaskStep, PlanStepPreview } from "../types";

import { buildPlanPrompt, buildModifyPlanPrompt } from "../prompts/planning-prompt";

/**

 * 任务规划器 — 将任务意图分解为有序、可执行的步骤计划（TaskPlan）。

 *

 * 优先用 LLM 输出步骤 JSON（安全等级/复杂度/依赖）；失败时回退为单步计划。

 */

export class TaskPlanner {

  /** LLM Provider，用于步骤分解 */

  private provider: LLMProvider;



/**
 * 构造任务规划器。
 * @param provider 用于步骤分解的 LLM Provider
 */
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

  async plan(

    intent: TaskIntent,

    onPreview?: (steps: PlanStepPreview[]) => void,

  ): Promise<TaskPlan> {

    const prompt = buildPlanPrompt(intent);



    try {

      const messages = [{ role: "user" as const, content: prompt }];

      let content = "";

      let reasoning = "";



      // #167：已回调过的预览条数，避免同一批步骤重复下发

      let lastPreviewCount = 0;

      for await (const chunk of this.provider.chat(messages, { model: "" })) {

        if (chunk.content) content += chunk.content;

        // 捕获规划推理（G1 深度思考）：o1/R1/QwQ 等 Provider 先吐 reasoning_content，零额外成本复用

        if (chunk.reasoning_content) reasoning += chunk.reasoning_content;

        // #167：每解析出一个**新的已闭合**顶层步骤就回调一次，

        // 让前端在规划期间就逐步长出清单，而不是干等整段 JSON。

        if (onPreview) {

          const preview = this.extractClosedSteps(content);

          if (preview.length > lastPreviewCount) {

            lastPreviewCount = preview.length;

            onPreview(preview);

          }

        }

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

    } catch {

      /* fall through */

    }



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

    const prompt = buildModifyPlanPrompt(plan, userChanges);



    try {

      const messages = [{ role: "user" as const, content: prompt }];

      let content = "";

      for await (const chunk of this.provider.chat(messages, { model: "" })) {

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

    } catch {

      /* fall through */

    }



    return plan;

  }



  /**

   * 将任意安全描述归一为 safe/caution/danger 三级。

   *

   * @param s 原始安全标识（可能含中英文关键词）

   * @returns 归一后的安全等级

   */

  /**

   * #167：从「仍在生成」的 JSON 数组文本里，增量抽取**已闭合的顶层步骤对象**。

   *

   * 按花括号配平切出完整对象再 JSON.parse；遇到未闭合的对象立即停止（等下一个 chunk），

   * 字符串内的花括号与转义引号均被正确跳过。只取顶层对象——嵌套 subSteps 随其一起闭合。

   *

   * @param text 当前已累计到的全部模型输出

   * @returns 已完整闭合的顶层步骤（按生成顺序）

   */

  extractClosedSteps(text: string): PlanStepPreview[] {

    const start = text.indexOf("[");

    if (start < 0) return [];

    const out: PlanStepPreview[] = [];

    let i = start + 1;

    while (i < text.length) {

      while (i < text.length && /[\s,]/.test(text[i])) i++;

      if (text[i] !== "{") break;

      let depth = 0;

      let inStr = false;

      let esc = false;

      let j = i;

      for (; j < text.length; j++) {

        const c = text[j];

        if (esc) {

          esc = false;

          continue;

        }

        if (c === "\\") {

          esc = true;

          continue;

        }

        if (c === '"') {

          inStr = !inStr;

          continue;

        }

        if (inStr) continue;

        if (c === "{") depth++;

        else if (c === "}") {

          depth--;

          if (depth === 0) break;

        }

      }

      if (depth !== 0) break; // 该对象尚未闭合，等后续 chunk

      try {

        const o = JSON.parse(text.slice(i, j + 1));

        out.push({

          index: typeof o?.index === "number" ? o.index : out.length + 1,

          description: String(o?.description || "").trim(),

          expectedOutcome: o?.expectedOutcome ? String(o.expectedOutcome).trim() : undefined,

        });

      } catch {

        /* 片段非法：不中断规划，等下一个 chunk 再试 */

      }

      i = j + 1;

    }

    return out;

  }



  private normalizeSafety(s: string): "safe" | "caution" | "danger" {

    const lower = (s || "").toLowerCase();

    if (lower.includes("danger") || lower.includes("危险")) return "danger";

    // 含 caution/注意/write/modify 视为需谨慎

    if (

      lower.includes("caution") ||

      lower.includes("注意") ||

      lower.includes("write") ||

      lower.includes("modify")

    )

      return "caution";

    return "safe";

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

          // #138c：预期产出（LLM 按提示词输出；缺失时回退动作描述，前端对同文做去重兜底）

          expectedOutcome: item.expectedOutcome || item.expected_output || item.description || "",

          safety: { level: this.normalizeSafety(item.safety || item.safetyLevel) },

          complexity: Math.min(Math.max(item.complexity || 3, 1), 10), // 缺省 3 并夹取至 [1,10]，防止 LLM 输出越界

          dependencies: item.dependencies || [],

          status: "pending",

          requiresConfirm: false,

          parentStepId: parentId ?? undefined,

          depth,

          path,

          // 功能 D：规划器标记的可委派步骤 → executePlan 走子代理分支

          delegateable: item.delegateable === true,

          subagentAsync: item.subagentAsync !== false,

        });

        const children = item.subSteps || item.children || item.steps;

        if (Array.isArray(children) && children.length > 0) {

          walk(children, depth + 1, path, id);

        }

      });

    };

    walk(parsed, 0, "", null);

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

    const safety =

      intent.scope.riskLevel === "high"

        ? ("danger" as const)

        : intent.scope.riskLevel === "medium"

          ? ("caution" as const)

          : ("safe" as const);



    return {

      id: crypto.randomUUID(),

      steps: [

        {

          id: crypto.randomUUID(),

          index: 1,

          description,

          safety: { level: safety },

          complexity: 3,

          dependencies: [],

          status: "pending",

          requiresConfirm: false,

          parentStepId: undefined,

          depth: 0,

          path: "1",

        },

      ],

      totalComplexity: 3,

      estimatedDuration: "5s",

    };

  }

}

