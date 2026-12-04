/**
 * SandboxExecOptions 类型。
 *
 * 由 code-style-ts 从 `sandbox-runner.ts` 提取（逻辑与类型分离）。
 */
import type { SandboxMode } from "./sandbox-mode";

export interface SandboxExecOptions {
  timeoutSec?: number;
  maxOutputBytes?: number;
  image?: string;
  mode?: SandboxMode;
}
