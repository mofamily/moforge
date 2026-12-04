/**
 * Interrupt request。
 *
 * 导出符号：InterruptRequest。
 */
import type { InterruptKind } from "./interrupt-kind";

/**
 * 统一中断请求（core executePlan 发出，等待用户响应，§4.6.2）。
 */
export interface InterruptRequest {
  kind: InterruptKind;
  /** 全局唯一中断 id（回传锚点） */
  interruptId: string;
  /** 锚定任务步骤（V3 树节点渲染） */
  stepId?: string;
  planId?: string;
  /** 给用户看的提问/说明 */
  title: string;
  message?: string;
  /** choice 选项 */
  options?: { id: string; label: string }[];
  /** 选项不足时允许自由录入（场景 C） */
  allowCustom?: boolean;
  /** 凭证/密钥输入（不落明纹、前端掩码） */
  mask?: boolean;
  /** 输入框占位提示 */
  placeholder?: string;
  /** confirm 风险等级 */
  riskLevel?: "safe" | "risky" | "dangerous";
}
