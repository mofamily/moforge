/**
 * SegMeta 类型。
 *
 * 由 code-style-ts 从 `activity.ts` 提取（逻辑与类型分离）。
 */
import type { SegStatus } from "./seg-status";

export interface SegMeta {
  kind: "meta";
  /** 稳定 id（同一语义复用时覆盖，如 context / planning / step:<id>） */
  id: string;
  tag: "context" | "plan" | "step" | "llm";
  label: string;
  target?: string;
  status?: SegStatus;
}