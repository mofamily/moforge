/**
 * 自主调度器（REQ-A1/A2/A6；design.md §3.1 唤醒合并）。
 *
 * 调度器是唯一不允许挂掉的组件：onWake 异常 catch 必须带日志（CONVENTIONS §2.3
 * 禁止空 catch），finally 恒重调度；watchdog 在 tick-lane 内部处理轮次超时。
 * 长睡眠分段（Node setTimeout 超 24.8 天溢出，constants.MAX_TIMER_DELAY_MS）。
 */
import type { AutonomyLogger, SchedulerState, WakeDecision } from "../../types/autonomy.types";
import { MAX_TIMER_DELAY_MS, LOG_SCOPE } from "./constants";

/** 纯函数：下一次唤醒决策（可单测）。返回 null = 不排程（开关关闭） */
export function computeNextWake(nowMs: number, state: SchedulerState): WakeDecision | null {
  if (!state.enabled) return null;
  // REQ-A2：消息优先于心跳（0ms 立即）。M1 阶段队列在服务层，深度经 state 传入。
  if (state.queueDepth > 0) {
    return { atMs: nowMs, reason: "pending message" };
  }
  let decision: WakeDecision = { atMs: nowMs + state.baseTickIntervalMs, reason: "idle heartbeat" };
  // REQ-A7 精确唤醒：下一个到期提醒早于心跳间隔时取其时刻（M2 启用，M1 恒 null）
  if (state.nextReminderAtMs !== null && state.nextReminderAtMs - nowMs < state.baseTickIntervalMs) {
    const dueIn = Math.max(0, state.nextReminderAtMs - nowMs);
    decision = {
      atMs: nowMs + Math.min(dueIn, MAX_TIMER_DELAY_MS),
      reason: dueIn > MAX_TIMER_DELAY_MS ? `reminder far future, rescan in segment` : "reminder due",
    };
  }
  return decision;
}

/** 唤醒回调签名：调度器只管"何时醒"，醒来做什么由 owner 决定（tick-lane）；结果值由 owner 自行落库 */
export type WakeHandler = (reason: string) => Promise<unknown>;

export class AutonomyScheduler {
  private timer: ReturnType<typeof setTimeout> | null = null;
  private running = false;
  private stopped = false;
  private immediatePending = false;

  constructor(
    private readonly getState: () => SchedulerState,
    private readonly onWake: WakeHandler,
    private readonly logger: AutonomyLogger,
  ) {}

  /** 启动调度循环：先排程，不立即唤醒（首唤醒由调用方显式触发，REQ-A1 语义归调用方） */
  start(): void {
    this.stopped = false;
    this.scheduleNext();
  }

  /** 停止（REQ-F2 急停）：取消 pending timer，之后任何排程调用都被忽略 */
  stop(): void {
    this.stopped = true;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }

  isRunning(): boolean {
    return this.running;
  }

  /** 外部触发立即唤醒（消息入队/手动触发）；正在处理中则标记，处理完由 finally 接续 */
  requestImmediate(): void {
    if (this.stopped) return;
    this.immediatePending = true;
    if (this.running) return;
    this.clearTimer();
    void this.fire("immediate request");
  }

  private clearTimer(): void {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }

  private scheduleNext(): void {
    if (this.stopped) return;
    this.clearTimer();
    const decision = computeNextWake(Date.now(), this.getState());
    if (!decision) {
      this.logger.info(LOG_SCOPE, `调度器不排程：开关关闭`);
      return;
    }
    const delay = Math.max(0, Math.min(decision.atMs - Date.now(), MAX_TIMER_DELAY_MS));
    this.logger.info(
      LOG_SCOPE,
      `下次心跳：${decision.reason}，${Math.round(delay / 1000)}s 后`,
    );
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.fire(decision.reason);
    }, delay);
    // 进程正常退出不被心跳 timer 拖住（服务层 shutdown 自有看门狗）
    this.timer.unref?.();
  }

  private async fire(reason: string): Promise<void> {
    if (this.stopped || this.running) return;
    this.running = true;
    try {
      await this.onWake(reason);
    } catch (err) {
      // REQ-A6：单轮失败绝不停止循环——吞异常但必须留日志（CONVENTIONS §2.3 禁静默）
      this.logger.error(LOG_SCOPE, `心跳轮异常（循环继续）`, err);
    } finally {
      this.running = false;
      if (this.immediatePending) {
        this.immediatePending = false;
        void this.fire("immediate pending");
        return;
      }
      this.scheduleNext();
    }
  }
}
