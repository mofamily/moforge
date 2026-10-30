/**
 * 单一权威「计划步骤」类型（根治 steps 路径 as any，§4.1.1）。
 */
export interface TaskPlanStep {
  id: string;
  index: number;
  title: string;
  description: string;
  expectedOutcome?: string;
  safety: "safe" | "risky" | "dangerous";
  complexity: "simple" | "moderate" | "complex";
  dependencies: string[];
  status?: "pending" | "running" | "completed" | "failed" | "skipped";
  /** 嵌套元数据（P1-2）：供前端按 depth/path 递归渲染折叠面板 */
  parentStepId?: string | null;
  depth: number;
  path: string;
  /** 该步规划/执行推理（G1/G2），可选 */
  thinking?: string;
}
