/**
 * 权限预设档位（§4.8.1 四档杠杆）：决定工具级门禁的默认松紧，是"信任渐进"的主开关。
 *
 * - 'autonomous' 自主：safe/risky 全放行，仅硬底线（dangerous）确认；
 * - 'balanced'  均衡（默认）：写操作（risky）**首次确认**，勾选「记住」后本会话放行；
 * - 'cautious'  谨慎：写操作**每次确认**（不接受「记住」）；
 * - 'strict'    严格：**所有工具**（含只读）每次确认。
 *
 * 硬底线不可被任何档位降级：dangerous（delete_file / git_push 等）永远确认且永不缓存。
 */
export type PermissionPreset = "autonomous" | "balanced" | "cautious" | "strict";
