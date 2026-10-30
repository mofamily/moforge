/**
 * 检索命中的文件上下文：路径 / 内容 / 相关度 / token 数。
 */
export interface FileContext {
  path: string;
  content: string;
  relevance: number; // 0-1
  tokens: number;
}
