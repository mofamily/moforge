/**
 * 会话相关类型（Conversation / SessionManager）
 */

import type { Message } from "./llm";

export interface Conversation {
  id: string;
  title: string;
  projectPath: string; // 会话绑定的项目目录（绝对路径）
  model: string; // 本会话使用的 LLM 模型标识
  messages: Message[]; // 该会话的完整消息历史
  createdAt: string;
  updatedAt: string;
}

export interface SessionManager {
  createConversation(projectPath: string, model: string): Conversation;
  getConversation(id: string): Conversation | null;
  listConversations(projectPath?: string): Conversation[];
  addMessage(conversationId: string, message: Message): void;
  deleteConversation(id: string): void;
}
