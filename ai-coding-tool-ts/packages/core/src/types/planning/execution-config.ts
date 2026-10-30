/**
 * 执行配置：决定直接执行还是先出计划、自动确认阈值、中断通道、评估续做。
 */
export interface ExecutionConfig {
  mode: "direct" | "plan"; // direct=直接执行；plan=先出计划并逐步确认（见 AutoConfirmGate）
  autoConfirm: {
    safeOperations: boolean; // 安全操作是否免确认自动执行
    destructiveOperations: boolean; // 是否放行「危险操作」免确认（硬底线，谨慎开启）
    complexityThreshold: number; // 复杂度超过此阈值（见 getComplexityValue）即需人工确认
  };
  interrupt: {
    enabled: boolean; // 是否启用中断确认通道（人机协同 HITL，见 interrupt 事件）
    atAnyStep: boolean; // 是否允许在任意（不仅危险）步骤插入中断点
  };
  evaluate: {
    autoSuggest: boolean; // 目标未达成时是否允许 Evaluator 自动续做建议
    maxIterations: number; // 自动续做的最大迭代次数上限
  };
}
