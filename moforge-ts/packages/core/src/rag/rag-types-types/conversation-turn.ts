/**
 * ConversationTurn 类型。
 *
 * 由 code-style-ts 从 `rag-types.ts` 自动拆分为每 interface 一文件；字段注释见内联。
 */

export interface ConversationTurn {
  turnId: number;
  role: "user" | "assistant";
  content: string;
  timestamp: number;
}

