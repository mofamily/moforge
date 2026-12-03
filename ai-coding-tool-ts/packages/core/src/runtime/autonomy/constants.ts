/**
 * 自主运行模块常量。
 *
 * 说明：CONVENTIONS §1.2 要求常量归共享 constants.ts；本模块按非侵入红线
 * （design.md §13#5）将常量收敛在模块内部，不修改共享 constants.ts。
 * 同一概念单一权威：本文件是 autonomy 域内唯一常量来源。
 */

/** autonomy.db 文件名（位于 dataPath() 下，与 sessions.db 同级但物理隔离） */
export const AUTONOMY_DB_FILE = "autonomy.db";

/** 心跳会话/通知的固定 sessionId（无 FK 约束，session-manager 仅作字符串存储） */
export const AUTONOMY_SESSION_ID = "__autonomy__";

/** 轮末自评注释标记：<!--tick-verdict {"value":"high","reason":"..."}--> */
export const TICK_VERDICT_MARKER_PREFIX = "<!--tick-verdict ";
export const TICK_VERDICT_MARKER_SUFFIX = "-->";

/** 心跳输入行前缀（设计对齐白龙马 formatTick：一行时间戳） */
export const TICK_INPUT_PREFIX = "TICK ";

/** 心跳轮工具循环上限（防工具循环失控；真实熔断另见 agent-loop 既有机制） */
export const DEFAULT_MAX_TICK_TURNS = 6;

/** 默认心跳间隔：20 分钟（REQ-A1；连续无价值轮触发自适应拉长，REQ-D2） */
export const DEFAULT_BASE_TICK_INTERVAL_MS = 20 * 60_000;

/** watchdog：单轮心跳超时强制中止（REQ-A5） */
export const DEFAULT_WATCHDOG_MS = 5 * 60_000;

/** 连续多少轮自评 none 后拉长间隔（REQ-D2） */
export const DEFAULT_MAX_CONSECUTIVE_NO_VALUE = 5;

/** 每日主动通知预算（REQ-F4） */
export const DEFAULT_DAILY_NOTIFY_BUDGET = 10;

/** 免打扰时段（REQ-F3）：[start, end) 小时，支持跨午夜 */
export const DEFAULT_QUIET_START_HOUR = 23;
export const DEFAULT_QUIET_END_HOUR = 8;

/** 免费模型 provider 前缀（墨桥写入约定，见 docs/design/墨家族生态扩展蓝图.md） */
export const FREE_PROVIDER_PREFIX = "mobridge-";

/** Node setTimeout 上限约 24.8 天，超限会立即触发——所有长睡眠必须分段（调研文档 §4） */
export const MAX_TIMER_DELAY_MS = 2_147_000_000;

/** tick_runs 保留天数（NFR-5：自主数据独立保留策略） */
export const TICK_RUNS_RETENTION_DAYS = 90;

/** 调度 scope 前缀（日志用） */
export const LOG_SCOPE = "autonomy";

/**
 * 心跳轮只读工具白名单（design.md §6.3；REQ-E3）。
 * 单一权威来源：core 常量（服务层与后续 M2/M3 工具注册共用）。
 * 结构性杜绝 HITL 挂起：非白名单工具根本不注册进心跳 ToolRegistry。
 */
export const TICK_TOOL_WHITELIST: ReadonlySet<string> = new Set([
  "read_file",
  "list_files",
  "grep",
  "glob",
  "web_search",
  "web_fetch",
  "git_status",
  "git_diff",
  "git_log",
  "process_list",
  "project_detect",
]);
