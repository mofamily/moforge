/**
 * 会话相关类型（Conversation / SessionManager）
 */

import type { Message } from './llm';

export interface Conversation {
  id: string;
  title: string;
  projectPath: string;
  model: string;
  messages: Message[];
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
