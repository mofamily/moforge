/**
 * 计划步骤（executePlan 内部运行态步骤，支持任意深度嵌套，功能 D 子代理委派）。
 */
export interface PlanStep {
  id: string;
  index: number;
  description: string;
  expectedOutcome: string;
  safety: "safe" | "risky" | "dangerous";
  complexity: "simple" | "moderate" | "complex";
  dependencies: string[];
  status?: "pending" | "running" | "completed" | "failed" | "skipped";
  /** 上级步骤 ID（NULL=一级 Step）；支持任意深度嵌套 */
  parentStepId?: string;
  /** 层级深度：0=一级, 1=二级（子步骤）… */
  depth?: number;
  /** 编号路径：'1' / '1.1' / '1.1.1' */
  path?: string;
  /** 运行期组装的嵌套子步骤（不持久化） */
  children?: PlanStep[];
  /** 功能 D：该步是否委派给子代理执行（由规划器标记；executePlan 据此走子代理分支而非主代理亲身执行） */
  delegateable?: boolean;
  /** 功能 D：是否异步（主代理派发后挂起等待唤醒）；当前委派步骤统一异步处理 */
  subagentAsync?: boolean;
}
