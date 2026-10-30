/**
 * 任务步骤（规划器产出的单步计划，支持任意深度嵌套，功能 D 子代理委派）。
 */
export interface TaskStep {
  id: string;
  index: number;
  description: string;
  /** #138c：该步骤完成后的预期产出（产物/验收标准），与 description 语义区分；供授权卡与执行上下文使用 */
  expectedOutcome?: string;
  safety: { level: "safe" | "caution" | "danger"; reason?: string };
  complexity: number;
  dependencies: number[];
  status: "pending" | "in_progress" | "completed" | "failed" | "skipped" | "paused";
  requiresConfirm: boolean;
  /** 上级步骤 ID（NULL=一级 Step）；支持任意深度嵌套 */
  parentStepId?: string;
  /** 层级深度：0=一级, 1=二级（子步骤）… */
  depth?: number;
  /** 编号路径：'1' / '1.1' / '1.1.1'，便于 UI 缩进与回放 */
  path?: string;
  /** 运行期组装的嵌套子步骤（不持久化，由读取侧按 parentStepId 组装） */
  children?: TaskStep[];
  /** 功能 D：该步是否委派给子代理执行（规划器标记） */
  delegateable?: boolean;
  /** 功能 D：是否异步（主代理派发后挂起等待唤醒） */
  subagentAsync?: boolean;
}
