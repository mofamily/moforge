/**
 * Intent analyzer。
 *
 * 导出符号：IntentAnalyzer。
 */
import type { LLMProvider, Message, TaskIntent } from "../types";

import { buildIntentExtractPrompt, buildIntentRefinePrompt } from "../prompts/intent-prompt";



/**

 * 意图分析器 — 将用户自然语言请求解析为结构化任务意图（TaskIntent）。

 *

 * 优先用 LLM 输出 JSON（goal/scope/constraints/missingInfo）；

 * LLM 不可用时回退到关键词规则，保证总有可用意图。

 */

export class IntentAnalyzer {

  /** LLM Provider，用于意图抽取 */

  private provider: LLMProvider;



/**
 * 构造意图分析器。
 * @param provider 用于意图抽取的 LLM Provider
 */
  constructor(provider: LLMProvider) {

    this.provider = provider;

  }



  /**

   * 分析用户消息，产出结构化任务意图。

   *

   * 失败安全：LLM 异常或解析失败时回退到关键词规则。

   *

   * @param message 用户请求文本

   * @param contextMessages 可选的历史消息（取最近 4 条作为上下文）

   * @returns 结构化任务意图

   */

  async analyze(message: string, contextMessages?: Message[]): Promise<TaskIntent> {

    // 仅取最近 4 条 user/assistant 消息作为上下文，控制 prompt 体积

    const contextText = contextMessages

      ? contextMessages

          .filter((m) => m.role === "user" || m.role === "assistant")

          .slice(-4)

          .map((m) => `${m.role}: ${typeof m.content === "string" ? m.content.slice(0, 200) : ""}`)

          .join("\n")

      : "无";



    const prompt = buildIntentExtractPrompt(message, contextText);



    try {

      const messages: Message[] = [{ role: "user", content: prompt }];

      let content = "";



      for await (const chunk of this.provider.chat(messages, { model: "" })) {

        if (chunk.content) content += chunk.content;

      }



      const jsonMatch = content.match(/\{[\s\S]*\}/);

      if (jsonMatch) {

        const parsed = JSON.parse(jsonMatch[0]);

        const operations: string[] = parsed.scope?.operations || [];

        const complexity = this.normalizeComplexity(parsed.complexity);

        return {

          goal: parsed.goal || message,

          scope: {

            files: parsed.scope?.files || [],

            operations,

            riskLevel: parsed.scope?.riskLevel || "medium",

          },

          constraints: parsed.constraints || [],

          missingInfo: parsed.missingInfo || [],

          complexity,

          // 【用户原则 2026-09-17 / #29】是否规划**以 LLM 的判断为唯一权威**（复杂→出步骤、简单→出结果）。

          // LLM 给出 requiresPlan 就直接采用；仅当 LLM 漏了该字段时，才用归一后的复杂度/动作启发式兜底。

          // 绝不反向用启发式覆盖 LLM 结论（那是上一版 #28 改错层级导致的问题）。

          requiresPlan:

            typeof parsed.requiresPlan === "boolean"

              ? parsed.requiresPlan

              : this.inferRequiresPlan(operations, complexity),

        };

      }

    } catch {

      /* fall through to fallback */

    }



    return this.fallbackIntent(message);

  }



  /**

   * 将任意复杂度描述归一为 simple/moderate/complex 三级。

   *

   * @param c 原始复杂度标识（可能含中英文关键词）

   * @returns 归一后的复杂度；缺失时默认 moderate

   */

  private normalizeComplexity(c: string): "simple" | "moderate" | "complex" {

    const lower = (c || "").toLowerCase();

    if (lower.includes("simple") || lower.includes("简单")) return "simple";

    if (lower.includes("complex") || lower.includes("复杂")) return "complex";

    return "moderate";

  }



  /**

   * 【兜底】启发式推断是否需要分步计划——**仅在 LLM 未返回 requiresPlan 字段时使用**。

   * 是否规划以 LLM 的意图判断为唯一权威（复杂/多步 → 出步骤），本方法不参与否决 LLM 的结论。

   * complex/moderate（几步及以上）→ true；simple（单步/问答）→ false；未给复杂度时看是否有落地动作。

   *

   * @param operations 已识别的操作类型

   * @param complexity 复杂度（可选，建议传归一化后的值）

   * @returns 是否需要 plan

   */

  private inferRequiresPlan(operations: string[], complexity?: string): boolean {

    const c = (complexity || "").toLowerCase();

    // #28：moderate（几步）即视为需要拆分，避免「复杂任务却一步结束、任务拆分面板空白」。

    // 仅 simple（单步动作）才跳过规划，pure 问答（无任何动作）自然不执行。

    if (c === "complex" || c === "moderate") return true;

    if (c === "simple") return false;

    const worldChanging = [

      "write",

      "delete",

      "run",

      "install",

      "build",

      "modify",

      "create",

      "refactor",

    ];

    return operations.some((op) => worldChanging.includes(op.toLowerCase()));

  }



  /**

   * 结合用户反馈，在原意图基础上微调（合并 scope/约束等）。

   *

   * @param intent 原始意图

   * @param userFeedback 用户的补充/修改意见

   * @returns 更新后的意图（LLM 失败时原样返回）

   */

  async refineWithFeedback(intent: TaskIntent, userFeedback: string): Promise<TaskIntent> {

    const prompt = buildIntentRefinePrompt(intent, userFeedback);



    try {

      const messages: Message[] = [{ role: "user", content: prompt }];

      let content = "";

      for await (const chunk of this.provider.chat(messages, { model: "" })) {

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

    } catch {

      /* fall through */

    }



    return intent;

  }



  /**

   * 关键词规则的意图兜底：按中英文动作词推断操作类型与风险等级。

   *

   * @param message 用户消息

   * @returns 结构化意图（无 LLM 时的最终结果）

   */

  private fallbackIntent(message: string): TaskIntent {

    const operations: string[] = [];

    // 小写化以便中英文关键词匹配

    const lower = message.toLowerCase();

    if (

      lower.includes("创建") ||

      lower.includes("新建") ||

      lower.includes("生成") ||

      lower.includes("搭建") ||

      lower.includes("实现") ||

      lower.includes("开发") ||

      lower.includes("重构") ||

      lower.includes("初始化") ||

      lower.includes("配置") ||

      lower.includes("部署") ||

      lower.includes("接入") ||

      lower.includes("整合") ||

      lower.includes("改造") ||

      lower.includes("升级") ||

      lower.includes("脚手架") ||

      lower.includes("安装") ||

      lower.includes("create") ||

      lower.includes("new") ||

      lower.includes("write") ||

      lower.includes("build") ||

      lower.includes("develop") ||

      lower.includes("implement") ||

      lower.includes("refactor") ||

      lower.includes("setup") ||

      lower.includes("scaffold")

    )

      operations.push("write");

    if (

      lower.includes("读取") ||

      lower.includes("查看") ||

      lower.includes("read") ||

      lower.includes("cat") ||

      lower.includes("show")

    )

      operations.push("read");

    if (

      lower.includes("删除") ||

      lower.includes("移除") ||

      lower.includes("delete") ||

      lower.includes("remove") ||

      lower.includes("rm")

    )

      operations.push("delete");

    if (

      lower.includes("运行") ||

      lower.includes("执行") ||

      lower.includes("启动") ||

      lower.includes("run") ||

      lower.includes("start") ||

      lower.includes("build")

    )

      operations.push("run");

    if (

      lower.includes("搜索") ||

      lower.includes("查找") ||

      lower.includes("find") ||

      lower.includes("search") ||

      lower.includes("grep")

    )

      operations.push("search");



    return {

      goal: message,

      scope: {

        files: [],

        operations: operations.length > 0 ? operations : ["read", "write"], // 无识别动作时兜底赋予读+写权限，避免意图过空

        // 含删除类操作则判定为高风险，否则默认中等

        riskLevel: operations.includes("delete") ? "high" : "medium",

      },

      constraints: [],

      missingInfo: [],

      complexity: this.inferRequiresPlan(operations) ? "moderate" : "simple",

      requiresPlan: this.inferRequiresPlan(operations),

    };

  }

}

