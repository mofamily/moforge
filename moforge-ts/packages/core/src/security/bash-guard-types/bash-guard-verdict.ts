/**
 * bash 命令路径围栏的裁决结果（#169）。
 *
 * 创建于 2026-10-18 12:04:51。
 *
 * - `protected`：命中凭据/密钥黑名单，属硬底线，不提供授权机会（仅环境变量显式放开）；
 * - `outside`：解析后落在工作目录与已授权目录之外，需经 HITL 授权卡批准（批准后按路径记入会话 allowlist）。
 */
export type BashGuardVerdict =
  | { ok: true }
  | { ok: false; kind: "protected"; path: string; pattern: string }
  | { ok: false; kind: "outside"; path: string };
