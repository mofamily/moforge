/**
 * 会话管理器：会话的创建 / 读取 / 列举 / 追加消息 / 删除。
 */
import type { Message } from "../llm";
import type { Conversation } from "./conversation";

export interface SessionManager {
  createConversation(projectPath: string, model: string): Conversation;
  getConversation(id: string): Conversation | null;
  listConversations(projectPath?: string): Conversation[];
  addMessage(conversationId: string, message: Message): void;
  deleteConversation(id: string): void;
}
