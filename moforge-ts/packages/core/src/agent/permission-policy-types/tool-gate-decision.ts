/**
 * ToolGateDecision 类型。
 *
 * 由 code-style-ts 从 `permission-policy.ts` 提取（逻辑与类型分离）。
 */

export interface ToolGateDecision {
  /** 是否需要向用户发起确认中断 */
  needsConfirm: boolean;
  /**
   * 是否允许参与信任缓存（命中则跳过中断；授权且勾选「记住」则写入）。
   * 硬底线与"显式加强监督"场景恒为 false，避免一次授权永久放行。
   */
  trustEligible: boolean;
  /** 判定来源，便于日志排查与中断卡文案 */
  reason: "hard-line" | "supervision" | "tool-approval" | "preset" | "auto-pass" | "tool-override";
}
