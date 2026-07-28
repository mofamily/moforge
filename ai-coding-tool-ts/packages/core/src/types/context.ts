/**
 * 上下文管理相关类型（分层记忆 KeyFact/ConversationThread + 项目上下文 ContextManager）
 */

import type { Message } from "./llm";

export interface KeyFact {
  id: string;
  category: "decision" | "requirement" | "constraint" | "finding"; // 关键事实类别：决策/需求/约束/发现
  content: string;
  turnId: number;
  timestamp: number;
}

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

export interface ProjectInfo {
  type: "node" | "java" | "python" | "go" | "rust" | "unknown";
  name: string;
  rootPath: string;
  configFiles: string[];
  structSummary: string;
}

export interface FileContext {
  path: string;
  content: string;
  relevance: number; // 0-1
  tokens: number;
}

export interface ContextManager {
  /** 检测项目信息 */
  detectProject(): Promise<ProjectInfo>;

  /** 搜索相关文件 */
  findRelevantFiles(query: string, maxTokens: number): Promise<FileContext[]>;

  /** 构建发送给 LLM 的消息列表 */
  buildMessages(userInput: string): Promise<Message[]>;
}
