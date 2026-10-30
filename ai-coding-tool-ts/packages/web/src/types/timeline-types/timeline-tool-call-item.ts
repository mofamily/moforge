/**
 * TimelineToolCallItem 类型。
 *
 * 由 code-style-ts 从 `timeline.ts` 提取（逻辑与类型分离）。
 */

export interface TimelineToolCallItem {
  /** 工具调用 id */
  toolCallId: string;
  /** 所属步骤 id */
  stepId: string;
  /** 工具名称 */
  toolName: string;
  /** 调用状态 */
  status: "running" | "success" | "error";
  /** 输入参数文本（JSON 缩进，可选） */
  inputText?: string;
  /** 输出文本（可选） */
  outputText?: string;
  /** 错误文本（可选） */
  errorText?: string;
}