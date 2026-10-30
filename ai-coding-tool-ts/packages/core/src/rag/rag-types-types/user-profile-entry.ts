/**
 * UserProfileEntry 类型。
 *
 * 由 code-style-ts 从 `rag-types.ts` 自动拆分为每 interface 一文件；字段注释见内联。
 */

export interface UserProfileEntry {
  /** 画像来源：G1 规划推理 / 中断反馈(拒绝·选择·补充) / 显式偏好 / 用户原始提问 */
  kind: "planner_thinking" | "interrupt_feedback" | "preference" | "user_question";
  /** 待嵌入的画像文本（如规划推理全文、用户拒绝某危险操作的说明） */
  text: string;
  /** 来源会话 ID（可空，画像跨会话共享） */
  sessionId?: string;
  /** 产生时间戳（毫秒） */
  timestamp?: number;
}

/** 跨会话用户画像检索结果 */
