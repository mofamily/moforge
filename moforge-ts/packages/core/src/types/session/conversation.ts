/**
 * 会话：一次完整对话的元信息与消息历史，绑定到具体项目目录与模型。
 */
import type { Message } from "../llm";

export interface Conversation {
  id: string;
  title: string;
  projectPath: string; // 会话绑定的项目目录（绝对路径）
  model: string; // 本会话使用的 LLM 模型标识
  messages: Message[]; // 该会话的完整消息历史
  createdAt: string;
  updatedAt: string;
}
