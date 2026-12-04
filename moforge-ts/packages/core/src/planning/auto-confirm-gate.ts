/**
 * Auto confirm gate。
 *
 * 导出符号：AutoConfirmGate。
 */
import type { ExecutionConfig, TaskStep, PlanStep, Supervision } from "../types";



/**

 * 自动确认安全门 — 决定某步骤可否在无人工确认下自动执行。

 *

 * 判定顺序：计划模式一律需确认 → 危险操作需确认（除非开启 destructiveOperations）

 * → 复杂度超阈值需确认 → 安全操作在开启 safeOperations 时自动确认。

 */

export class AutoConfirmGate {

  /** 执行配置（含模式与自动确认策略） */

  private config: ExecutionConfig;

  /** 执行监督策略（§4.8）：step=每步确认 / risky-only=仅危险 / full=逐操作。下沉 core 后由 executePlan 注入 */

  private supervision?: Supervision;



/**
 * 构造自动确认安全门。
 * @param config 执行配置（含执行模式与自动确认策略）
 * @param supervision 执行监督策略（step / risky-only / full），由 executePlan 注入
 */
  constructor(config: ExecutionConfig, supervision?: Supervision) {

    this.config = config;

    this.supervision = supervision;

  }



  /** 统一提取安全等级字符串（兼容 TaskStep 的 {level} 与 PlanStep 的 'safe'|'risky'|'dangerous' 字符串两种写法） */

  private getSafetyLevel(safety: TaskStep["safety"] | PlanStep["safety"]): string {

    if (typeof safety === "object" && safety !== null) {

      return safety.level;

    }

    return String(safety);

  }



  /** 提取安全原因说明，缺省时回退到步骤描述 */

  private getSafetyReason(safety: TaskStep["safety"], fallback?: string): string | undefined {

    if (typeof safety === "object" && safety !== null) {

      return safety.reason;

    }

    return fallback;

  }



  /**

   * 将复杂度归一为数值（simple=1 / moderate=5 / complex=10）。

   *

   * @param step 任务步骤

   * @returns 复杂度数值

   */

  private getComplexityValue(step: TaskStep): number {

    if (typeof step.complexity === "number") {

      return step.complexity;

    }

    const map: Record<string, number> = { simple: 1, moderate: 5, complex: 10 };

    return map[String(step.complexity)] ?? 0;

  }



  /**

   * 安全检查：判断单个步骤是否可自动执行。

   *

   * @param step 待判定的任务步骤

   * @returns auto=true 表示可自动执行；否则给出需要确认的原因

   */

  check(step: TaskStep): { auto: boolean; reason?: string } {

    // 计划模式：所有步骤均需人工确认

    if (this.config.mode === "plan") {

      return { auto: false, reason: "计划模式，需要确认所有步骤" };

    }



    const safetyLevel = this.getSafetyLevel(step.safety);

    const safetyReason = this.getSafetyReason(step.safety, step.description);



    // 危险操作：除非显式开启 destructiveOperations，否则必须确认

    if (safetyLevel === "danger" && !this.config.autoConfirm.destructiveOperations) {

      return { auto: false, reason: `危险操作: ${safetyReason || step.description}` };

    }



    // 复杂度超阈值：超出自动确认上限，需人工把关

    const complexity = this.getComplexityValue(step);

    if (complexity > this.config.autoConfirm.complexityThreshold) {

      return {

        auto: false,

        reason: `复杂度 ${complexity} 超过阈值 ${this.config.autoConfirm.complexityThreshold}`,

      };

    }



    // 安全操作且开启 safeOperations：自动确认

    if (safetyLevel === "safe" && this.config.autoConfirm.safeOperations) {

      return { auto: true };

    }



    return { auto: true }; // 默认放行：未触发上述任何拦截（如已开 destructiveOperations 的危险操作、或普通 moderate 步骤）即自动执行

  }



  /**

   * PlanStep 适配（决策①下沉 core）：判断某步骤在执行前是否需通过 `interrupt` 通道向用户确认。

   *

   * 与 `check` 的区别：本方法直接吃 `PlanStep`（安全等级为 'safe'|'risky'|'dangerous' 字符串），

   * 并叠加 `supervision` 监督策略（§4.8）判定中断粒度：

   * - supervision==='off'：步骤级不打扰，仅硬底线（dangerous）中断，交由工具级权限档位把关；

   * - supervision==='step' / 'full'：每个步骤都需确认（full 还在工具级逐个确认）；

   * - supervision==='risky-only'：仅 'risky' / 'dangerous' 步骤中断，safe 自动执行；

   * - 硬底线：'dangerous' 且未开启 destructiveOperations 时永远中断（不受信任缓存放行）。

   *

   * @param step 已适配为 PlanStep 的任务步骤

   * @param supervisionOverride 可选，覆盖构造时传入的 supervision

   * @returns 是否需要向用户发送 interrupt 等待确认

   */

  shouldInterruptPlanStep(step: PlanStep, supervisionOverride?: Supervision): boolean {

    const sup = supervisionOverride || this.supervision || "step";

    const level = this.getSafetyLevel(step.safety);



    // 硬底线 CONFIRM：危险操作除非显式开启 destructiveOperations，否则永远中断

    if (level === "dangerous" && !this.config.autoConfirm.destructiveOperations) {

      return true;

    }

    // 关闭步骤级监督：只保留硬底线，其余交由工具级权限档位（§4.8.1）把关

    if (sup === "off") {

      return false;

    }

    // 每步确认 / 逐操作：每步都中断

    if (sup === "step" || sup === "full") {

      return true;

    }

    // 仅危险：risky / dangerous 中断，safe 自动

    if (sup === "risky-only") {

      return level === "dangerous" || level === "risky";

    }

    // 兜底：仅危险中断

    return level === "dangerous";

  }



  /**

   * 批量检查步骤，分流为可自动执行与需确认两组。

   *

   * @param steps 任务步骤列表

   * @returns confirmed 可自动执行；pending 需人工确认（标记 requiresConfirm）

   */

  checkAll(steps: TaskStep[]): { confirmed: TaskStep[]; pending: TaskStep[] } {

    const confirmed: TaskStep[] = [];

    const pending: TaskStep[] = [];



    for (const step of steps) {

      const result = this.check(step);

      if (result.auto) {

        confirmed.push(step);

      } else {

        pending.push({ ...step, requiresConfirm: true });

      }

    }



    return { confirmed, pending };

  }

}

