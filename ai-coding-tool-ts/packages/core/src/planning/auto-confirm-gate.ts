import type { ExecutionConfig, TaskStep } from '../index';

export class AutoConfirmGate {
  private config: ExecutionConfig;

  constructor(config: ExecutionConfig) {
    this.config = config;
  }

  private getSafetyLevel(safety: TaskStep['safety']): string {
    if (typeof safety === 'object' && safety !== null) {
      return safety.level;
    }
    return String(safety);
  }

  private getSafetyReason(safety: TaskStep['safety'], fallback?: string): string | undefined {
    if (typeof safety === 'object' && safety !== null) {
      return safety.reason;
    }
    return fallback;
  }

  private getComplexityValue(step: TaskStep): number {
    if (typeof step.complexity === 'number') {
      return step.complexity;
    }
    const map: Record<string, number> = { simple: 1, moderate: 5, complex: 10 };
    return map[String(step.complexity)] ?? 0;
  }

  check(step: TaskStep): { auto: boolean; reason?: string } {
    if (this.config.mode === 'plan') {
      return { auto: false, reason: '计划模式，需要确认所有步骤' };
    }

    const safetyLevel = this.getSafetyLevel(step.safety);
    const safetyReason = this.getSafetyReason(step.safety, step.description);

    if (safetyLevel === 'danger' && !this.config.autoConfirm.destructiveOperations) {
      return { auto: false, reason: `危险操作: ${safetyReason || step.description}` };
    }

    const complexity = this.getComplexityValue(step);
    if (complexity > this.config.autoConfirm.complexityThreshold) {
      return { auto: false, reason: `复杂度 ${complexity} 超过阈值 ${this.config.autoConfirm.complexityThreshold}` };
    }

    if (safetyLevel === 'safe' && this.config.autoConfirm.safeOperations) {
      return { auto: true };
    }

    return { auto: true };
  }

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
