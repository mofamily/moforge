/**
 * SegAsk 类型。
 *
 * 由 code-style-ts 从 `activity.ts` 提取（逻辑与类型分离）。
 */
import type { AskAView } from "./ask-a-view";
import type { AskQView } from "./ask-q-view";

export interface SegAsk {
  kind: "ask";
  /** = interruptId（与 pendingInterrupt 对齐，便于 updateAsk 定位） */
  id: string;
  status: "asked" | "answered" | "timeout";
  /** 提问（结构化，渲染用） */
  questions: AskQView[];
  /** 回答（answered 后填充，来自 ask_resolved 事件） */
  answers?: AskAView[];
  ts: string;
}