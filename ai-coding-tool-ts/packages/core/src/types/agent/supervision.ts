/**
 * 执行监督策略（§4.8）：控制「关闭/每步/仅危险/逐操作」的中断粒度。
 *
 * 与 `PermissionPreset` 正交：预设决定"默认松紧"，supervision 是用户临时**加强**监督的旋钮。
 * - 'off'：不额外加强，完全由权限预设裁决（计划步骤仅危险级中断）；
 * - 'step'：计划模式每个步骤前确认（默认，工具级仍由预设裁决）；
 * - 'risky-only'：risky 及以上的步骤/工具强制确认（不吃信任缓存）；
 * - 'full'：每个工具调用前都确认（最强，不吃信任缓存）。
 */
export type Supervision = "off" | "step" | "risky-only" | "full";
