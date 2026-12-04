/**
 * SegText 类型。
 *
 * 由 code-style-ts 从 `activity.ts` 提取（逻辑与类型分离）。
 */

export interface SegText {
  kind: "text";
  text: string;
  /** 仍在流式输出中（用于展示光标/占位） */
  streaming?: boolean;
  /**
   * 通道（#185）：answer = 交付给用户的正文，process = 执行过程中的旁白。
   *
   * 判定规则由 store 维护：新到的文本先记 answer；一旦后面跟着工具/文件/思考/提问，
   * 说明它只是过程叙述，由 store 翻转为 process 并移入执行过程区。
   * 本轮最后一个（其后再无过程事件的）文本段保持 answer，即「结论正文」。
   */
  channel?: "answer" | "process";
}
