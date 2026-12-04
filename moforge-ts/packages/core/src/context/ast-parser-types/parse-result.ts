/**
 * ParseResult 类型。
 *
 * 由 code-style-ts 从 `ast-parser.ts` 提取（逻辑与类型分离）。
 */
import type { SyntaxNode } from "./syntax-node";

export interface ParseResult {
  /** 解析的文件路径 */
  filePath: string;
  /** 检测到的语言（typescript/javascript/python/...） */
  language: string;
  /** 顶层函数/方法声明 */
  functions: SyntaxNode[];
  /** 顶层类声明 */
  classes: SyntaxNode[];
  /** 导入语句 */
  imports: SyntaxNode[];
  /** 导出语句 */
  exports: SyntaxNode[];
  /** 文件总行数 */
  lineCount: number;
  /** 解析失败时的错误信息 */
  error?: string;
}
