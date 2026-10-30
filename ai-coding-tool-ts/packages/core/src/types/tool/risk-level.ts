/**
 * 工具风险等级。
 *
 * - 'safe'      无副作用（只读 / 查询）
 * - 'moderate'  需留意（写操作 / 外部调用）
 * - 'dangerous' 高危，通常须人工审批（如 delete_file / git_push）
 */
export type RiskLevel = "safe" | "moderate" | "dangerous";
