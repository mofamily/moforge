/**
 * SyntaxNode 类型。
 *
 * 由 code-style-ts 从 `ast-parser.ts` 提取（逻辑与类型分离）。
 */

export interface SyntaxNode {
  /** 语法节点类型，如 function_declaration / class_declaration */
  type: string;
  /** 节点名称（函数名/类名/导入路径），匿名时回退为 (anonymous) */
  name: string;
  /** 起始行（1-based） */
  startLine: number;
  /** 结束行（1-based，含） */
  endLine: number;
  /** 起始列 */
  startColumn: number;
  /** 结束列 */
  endColumn: number;
  /** 子节点（当前实现未递归填充，留空） */
  children: SyntaxNode[];
  /** 节点源码文本（截取至 500 字符） */
  text: string;
}
