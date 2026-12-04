/**
 * Agent 循环状态机快照。
 */
export interface AgentState {
  turns: number;
  maxTurns: number;
  status: "idle" | "thinking" | "acting" | "done" | "error" | "paused"; // Agent 循环状态机：空闲/思考/行动/完成/出错/暂停
}
