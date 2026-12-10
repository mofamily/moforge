/**
 * 自主运行（Autonomy）共享类型契约。
 *
 * 归属：docs/design/autonomy/（需求 / 设计 / 开发计划）。
 * 非侵入约束：本文件为纯类型，不引入任何运行时逻辑；除本文件与其余 autonomy 新增文件外，
 * 自主运行功能不修改墨坊任何既有文件（design.md §2 三级触碰分类）。
 */
import type { ToolRegistry } from "../tools/tool-registry";

/** 自主模块日志接口：由服务层适配墨坊统一 logger 注入（CONVENTIONS §2.4，业务代码禁止散落 console） */
export interface AutonomyLogger {
  info(scope: string, msg: string): void;
  warn(scope: string, msg: string, err?: unknown): void;
  error(scope: string, msg: string, err?: unknown): void;
}

/** 轮末自评（REQ-D1）：模型在心跳轮回复末尾以注释形式输出，解析失败按 none 处理 */
export type TickVerdictValue = "high" | "low" | "none";

/**
 * 目标评估（M4，REQ-G2）：模型在自评 JSON 里可选输出 goal 字段，汇报某个[活跃目标]的进展。
 * 只接受当前活跃清单里的 id（tick-lane 校验，防幻觉改写其他目标）；字段畸形整体丢弃，不影响 verdict 本身。
 */
export interface TickGoalAssessment {
  id: string;
  /** 一句话进展（追加进 goals.progress_log，带时间戳） */
  progress: string;
  /** 目标已达成 → 状态收口为 done */
  done: boolean;
  /** 建议的下轮复查推迟分钟数（1-1440）；null = 不排期，按默认心跳节奏 */
  nextCheckMinutes: number | null;
}

export interface TickVerdict {
  value: TickVerdictValue;
  reason: string;
  /** 目标评估（M4 可选字段；缺失/畸形 = 无目标更新） */
  goal?: TickGoalAssessment;
}

/** 心跳轮执行结果（内存态；持久化形态见 TickRunRecord） */
export interface TickTurnResult {
  tickId: string;
  reason: string;
  providerId: string | null;
  model: string | null;
  turns: number;
  toolCalls: number;
  text: string;
  verdict: TickVerdict;
  durationMs: number;
  status: "ok" | "error" | "watchdog" | "skipped";
  error?: string;
}

/** tick_runs 行（持久化） */
export interface TickRunRecord {
  id: string;
  startedAt: string;
  finishedAt: string | null;
  reason: string;
  providerId: string | null;
  model: string | null;
  turns: number;
  toolCalls: number;
  verdictValue: TickVerdictValue;
  verdictReason: string;
  note: string;
  durationMs: number;
  status: string;
}

/** goals 行（M4 启用：目标生命周期 = 创建 → 心跳核查回写进展/排期 → done/failed 收口） */
export interface GoalRecord {
  id: string;
  statement: string;
  origin: "user" | "self";
  successCriteria: string;
  status: "active" | "paused" | "done" | "failed";
  nextCheckAt: string | null;
  progressLog: string;
  createdAt: string;
  updatedAt: string;
}

/** sensors 行（M3 启用，M1 先建表） */
export interface SensorRecord {
  id: string;
  kind: "file-watch" | "webpage-diff" | "rss" | "command" | "git-repo";
  configJson: string;
  pollIntervalMs: number;
  lastStateJson: string | null;
  lastCheckedAt: string | null;
  failCount: number;
  status: "active" | "paused";
  createdAt: string;
}

/** sensor_events 行（M3 启用，M1 先建表） */
export interface SensorEventRecord {
  id: string;
  sensorId: string;
  detectedAt: string;
  summary: string;
  diff: string;
  action: "ignore" | "record" | "notify" | "wake";
  importance: number;
}

/** strategy_notes 行（M5 启用，M1 先建表） */
export interface StrategyNoteRecord {
  id: string;
  week: string;
  content: string;
  proposalsJson: string;
  createdAt: string;
}

/** 自主模块运行时配置（持久化在 autonomy.db meta 表；默认值见模块 config.ts） */
export interface AutonomyConfigValues {
  enabled: boolean;
  baseTickIntervalMs: number;
  watchdogMs: number;
  maxTickTurns: number;
  maxConsecutiveNoValue: number;
  dailyNotifyBudget: number;
  quietStartHour: number;
  quietEndHour: number;
  freeProviderPrefix: string;
  historyKeepTurns: number;
}

/** 调度器状态快照（computeNextWake 纯函数入参） */
export interface SchedulerState {
  enabled: boolean;
  queueDepth: number;
  baseTickIntervalMs: number;
  /** 下一个到期提醒时刻（毫秒时间戳）；M2 前恒为 null */
  nextReminderAtMs: number | null;
}

/** 下一次唤醒决策 */
export interface WakeDecision {
  atMs: number;
  reason: string;
}

/** 预算状态（REQ-F4：每日主动通知预算；REQ-F3：免打扰时段） */
export interface BudgetState {
  dateKey: string;
  usedToday: number;
  budget: number;
  quietHours: boolean;
}

/** 心跳轮上下文（组装进用户消息，控制在极小体积——tick 成本的主要旋钮） */
export interface TickContextBlock {
  reason: string;
  recentNotes: string[];
  activeGoals: string[];
  capabilityCard: string;
  boundaryCard: string;
}

/**
 * 自主模块依赖注入契约：全部为墨坊既有能力的只读复用（design.md §2.1"只读复用"级）。
 * autonomy 引擎不 import 墨坊实现细节，只依赖本接口——墨坊重构时仅在服务层接线处适配。
 */
export interface AutonomyDeps {
  logger: AutonomyLogger;
  /** 心跳轮白名单工具注册表（服务层用 core 工具工厂构建，只读子集） */
  toolRegistry: ToolRegistry;
  /** 工具执行的工作区根目录（ToolContext.workspacePath） */
  workspacePath: string;
  /** 基础系统提示词（复用 buildSystemPrompt 产出；TICK Handling 段由模块追加） */
  getBaseSystemPrompt(): Promise<string>;
  /** 通知路由（服务层适配 sessionManager.addNotification；内部须先过预算） */
  notify(title: string, body: string): Promise<void>;
}
