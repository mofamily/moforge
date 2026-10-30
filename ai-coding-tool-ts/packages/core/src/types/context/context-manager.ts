/**
 * 上下文管理器：负责项目信息探测、相关文件检索，以及构建发往 LLM 的消息列表。
 */
import type { Message } from "../llm";
import type { ProjectInfo } from "./project-info";
import type { FileContext } from "./file-context";

export interface ContextManager {
  /** 检测项目信息 */
  detectProject(): Promise<ProjectInfo>;

  /** 搜索相关文件 */
  findRelevantFiles(query: string, maxTokens: number): Promise<FileContext[]>;

  /** 构建发送给 LLM 的消息列表 */
  buildMessages(userInput: string): Promise<Message[]>;
}
