import type { ExecutionConfig, TaskStep } from '../index';

export class AutoConfirmGate {
  private config: ExecutionConfig;

  constructor(config: ExecutionConfig) {
    this.config = config;
  }

  check(step: TaskStep): { auto: boolean; reason?: string } {
    if (this.config.mode === 'plan') {
      return { auto: false, reason: '计划模式，需要确认所有步骤' };
    }

    if (step.safety.level === 'danger' && !this.config.autoConfirm.destructiveOperations) {
      return { auto: false, reason: `危险操作: ${step.safety.reason || step.description}` };
    }

    if (step.complexity > this.config.autoConfirm.complexityThreshold) {
      return { auto: false, reason: `复杂度 ${step.complexity} 超过阈值 ${this.config.autoConfirm.complexityThreshold}` };
    }

    if (step.safety.level === 'safe' && this.config.autoConfirm.safeOperations) {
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
