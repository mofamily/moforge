/**
 * I agent loop。
 *
 * 导出符号：IAgentLoop。
 */
import type { ContentBlock } from "../llm";
import type { AgentState } from "./agent-state";
import type { AgentEvent } from "./agent-event";
import type { ExecutionPlan } from "./execution-plan";

/**
 * Agent 循环接口：统一直接模式与计划模式的执行入口。
 */
export interface IAgentLoop {
  run(userMessage: string | ContentBlock[]): AsyncIterable<AgentEvent>;
  executePlan?(userMessage: string, plan: ExecutionPlan): AsyncIterable<AgentEvent>;
  getState(): AgentState;
}
