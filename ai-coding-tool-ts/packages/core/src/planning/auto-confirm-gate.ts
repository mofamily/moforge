import type { ExecutionConfig, TaskStep } from '../index';

/**
 * 自动确认安全门 — 决定某步骤可否在无人工确认下自动执行。
 *
 * 判定顺序：计划模式一律需确认 → 危险操作需确认（除非开启 destructiveOperations）
 * → 复杂度超阈值需确认 → 安全操作在开启 safeOperations 时自动确认。
 */
export class AutoConfirmGate {
  /** 执行配置（含模式与自动确认策略） */
  private config: ExecutionConfig;

  constructor(config: ExecutionConfig) {
    this.config = config;
  }

  /** 统一提取安全等级字符串（兼容 "safe"/{level} 两种写法） */
  private getSafetyLevel(safety: TaskStep['safety']): string {
    if (typeof safety === 'object' && safety !== null) {
      return safety.level;
    }
    return String(safety);
  }

  /** 提取安全原因说明，缺省时回退到步骤描述 */
  private getSafetyReason(safety: TaskStep['safety'], fallback?: string): string | undefined {
    if (typeof safety === 'object' && safety !== null) {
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
    if (typeof step.complexity === 'number') {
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
    if (this.config.mode === 'plan') {
      return { auto: false, reason: '计划模式，需要确认所有步骤' };
    }

    const safetyLevel = this.getSafetyLevel(step.safety);
    const safetyReason = this.getSafetyReason(step.safety, step.description);

    // 危险操作：除非显式开启 destructiveOperations，否则必须确认
    if (safetyLevel === 'danger' && !this.config.autoConfirm.destructiveOperations) {
      return { auto: false, reason: `危险操作: ${safetyReason || step.description}` };
    }

    // 复杂度超阈值：超出自动确认上限，需人工把关
    const complexity = this.getComplexityValue(step);
    if (complexity > this.config.autoConfirm.complexityThreshold) {
      return { auto: false, reason: `复杂度 ${complexity} 超过阈值 ${this.config.autoConfirm.complexityThreshold}` };
    }

    // 安全操作且开启 safeOperations：自动确认
    if (safetyLevel === 'safe' && this.config.autoConfirm.safeOperations) {
      return { auto: true };
    }

    return { auto: true };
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
