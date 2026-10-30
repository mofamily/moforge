/**
 * SegStatus 类型。
 *
 * 由 code-style-ts 从 `activity.ts` 提取（逻辑与类型分离）。
 */

export type SegStatus = "running" | "done" | "error" | "awaiting" | "rejected";