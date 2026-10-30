/**
 * BashVerdict 类型。
 *
 * 由 code-style-ts 从 `sandbox.ts` 提取（逻辑与类型分离）。
 */

export interface BashVerdict {
  /** 是否被沙箱拒绝（拒绝时不执行命令，直接返回失败结果） */
  blocked: boolean;
  /** 拒绝原因（blocked 时填充） */
  blockReason?: string;
  /** 实际生效的工作目录（收监后恒为工作目录根） */
  effectiveCwd: string;
  /** 生效的最大输出字节数 */
  maxOutputBytes: number;
}
