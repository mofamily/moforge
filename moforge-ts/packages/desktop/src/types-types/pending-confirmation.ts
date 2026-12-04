/**
 * PendingConfirmation 类型。
 *
 * 由 code-style-ts 从 `types.ts` 提取（逻辑与类型分离）。
 */

export interface PendingConfirmation {
  /** 中断 id（= 后端 interrupt 事件的 interruptId，回传 interrupt_result 用） */
  confirmId: string;
  /** 提示信息 */
  message: string;
  /** 关联工具名称（可选） */
  toolName?: string;
  /** 风险等级（可选） */
  riskLevel?: string;
  /** 中断种类（confirm 授权 / choice 选项 / input 自由录入 / batch 批量问卷） */
  kind?: "confirm" | "choice" | "input" | "batch";
  /** 中断标题（给用户看的提问/说明） */
  title?: string;
}