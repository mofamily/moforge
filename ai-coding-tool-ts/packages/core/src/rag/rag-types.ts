/**
 * RAG 服务共享类型（从 rag-service.ts 拆出，供 agent-loop / context 层跨文件引用）
 */

import type { EmbeddingProvider } from './embedding-provider';

export interface RagConfig {
  workspacePath: string;
  embeddingProvider: EmbeddingProvider;
  maxFileSize?: number;
  extensions?: string[];
}

export interface IndexOptions {
  forceReindex?: boolean;
  onProgress?: (current: number, total: number, filePath: string) => void;
}

export interface SearchOptions {
  fileTypes?: string[];
  minScore?: number;
}

export interface SearchResult {
  filePath: string;
  startLine: number;
  endLine: number;
  content: string;
  score: number;
}

export interface ConversationTurn {
  turnId: number;
  role: 'user' | 'assistant';
  content: string;
  timestamp: number;
}

export interface MemorySearchResult {
  summary: string;
  score: number;
  turnId: number;
  role: string;
  timestamp: number;
}

/** 跨会话用户画像条目（§4.7.2 ②，越用越理解用户） */
export interface UserProfileEntry {
  /** 画像来源：G1 规划推理 / 中断反馈(拒绝·选择·补充) / 显式偏好 */
  kind: 'planner_thinking' | 'interrupt_feedback' | 'preference';
  /** 待嵌入的画像文本（如规划推理全文、用户拒绝某危险操作的说明） */
  text: string;
  /** 来源会话 ID（可空，画像跨会话共享） */
  sessionId?: string;
  /** 产生时间戳（毫秒） */
  timestamp?: number;
}

/** 跨会话用户画像检索结果 */
export interface UserProfileResult {
  summary: string;
  score: number;
  kind: string;
}

/** 任务步骤索引条目（§4.7.2 ①，双写 + 过往任务召回） */
export interface TaskStepIndexEntry {
  planId: string;
  stepId: string;
  sessionId?: string;
  title: string;
  description: string;
  expectedOutcome?: string;
  status?: string;
}

/** 任务步骤检索结果 */
export interface TaskStepSearchResult {
  summary: string;
  score: number;
  planId: string;
  stepId: string;
}

export interface IndexStats {
  files: number;
  chunks: number;
  durationMs: number;
}
