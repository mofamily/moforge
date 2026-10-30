/**
 * 对话线程：一组相关轮次的话题聚合，支持父子嵌套与关键事实挂载。
 */
import type { KeyFact } from "./key-fact";
export interface ConversationThread {
  id: string;
  name: string;
  summary: string;
  parentThreadId?: string;
  turnIds: number[];
  keyFacts: KeyFact[];
  status: "active" | "archived";
  createdAt: number;
  updatedAt: number;
}
