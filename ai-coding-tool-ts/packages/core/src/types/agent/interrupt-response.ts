/**
 * Interrupt response。
 *
 * 导出符号：InterruptResponse。
 */
import type { InterruptKind } from "./interrupt-kind";

/**
 * 用户对一次中断的响应（回传 core，触发记忆回流重推理，§4.6.2）。
 */
export type InterruptResponse =
  | {
      kind: "confirm";
      approved: boolean;
      reason?: string;
      /** 用户勾选「记住此授权」（§4.8.2 信任渐进，仅非危险级生效） */
      remember?: boolean;
    }
  | { kind: "choice"; optionId: string }
  | { kind: "input"; text: string }
  | {
      kind: "batch";
      answers: Array<{
        qid: string;
        kind: "choice" | "input";
        /** 单选答案（与 optionIds 互斥） */
        optionId?: string;
        /** #239 多选答案：勾选的选项 id 列表（与 optionId 互斥） */
        optionIds?: string[];
        text?: string;
      }>;
    };
