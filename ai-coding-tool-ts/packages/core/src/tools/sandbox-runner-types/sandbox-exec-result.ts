/**
 * SandboxExecResult 类型。
 *
 * 由 code-style-ts 从 `sandbox-runner.ts` 提取（逻辑与类型分离）。
 */

export interface SandboxExecResult {
  success: boolean;
  output: string;
  error?: string;
  exitCode?: number | null;
}
