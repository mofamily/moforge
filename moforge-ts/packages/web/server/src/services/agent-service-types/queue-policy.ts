/**
 * QueuePolicy 类型。
 *
 * 由 code-style-ts 从 `agent-service.ts` 提取（逻辑与类型分离）。
 */

export type QueuePolicy = "serial" | "drop_oldest" | "priority" | "reject";