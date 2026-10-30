/**
 * SandboxBackend 类型。
 *
 * 由 code-style-ts 从 `sandbox-runner.ts` 提取（逻辑与类型分离）。
 */
import type { SandboxExecOptions } from "./sandbox-exec-options";
import type { SandboxExecResult } from "./sandbox-exec-result";

export interface SandboxBackend {
  exec(command: string, opts?: SandboxExecOptions): Promise<SandboxExecResult>;
  destroy?(): Promise<void>;
}
