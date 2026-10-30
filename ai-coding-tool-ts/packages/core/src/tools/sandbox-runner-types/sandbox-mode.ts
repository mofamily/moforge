/**
 * SandboxMode 类型。
 *
 * 由 code-style-ts 从 `sandbox-runner.ts` 提取（逻辑与类型分离）。
 */

export type SandboxMode = "policy" | "docker" | "os" | "windows-sandbox" | "microvm";
