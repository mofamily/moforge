/**
 * AST Parser — 基于 tree-sitter 的代码语法树分析
 *
 * 支持语言: TypeScript/JavaScript, Python, Java, Go, Rust
 * 提供: 解析代码结构、查找函数/类定义、提取依赖关系
 */
import * as path from "path";
import { promises as fs } from "fs";

let Parser: any = null;
let parserAvailable = false;

try {
  Parser = require("tree-sitter");
  parserAvailable = true;
} catch {
  // tree-sitter 不可用时降级为纯文本分析
}

const LANG_MODULES: Record<string, string> = {
  ".ts": "tree-sitter-typescript",
  ".tsx": "tree-sitter-typescript",
  ".js": "tree-sitter-javascript",
  ".jsx": "tree-sitter-javascript",
  ".py": "tree-sitter-python",
  ".java": "tree-sitter-java",
  ".go": "tree-sitter-go",
  ".rs": "tree-sitter-rust",
};

const LANG_LOADED = new Map<string, any>();

function getGrammarForFile(filePath: string): any | null {
  if (!parserAvailable) return null;
  const ext = path.extname(filePath).toLowerCase();
  const moduleName = LANG_MODULES[ext];
  if (!moduleName) return null;

  if (LANG_LOADED.has(moduleName)) return LANG_LOADED.get(moduleName);

  try {
    const lang = require(moduleName);
    LANG_LOADED.set(moduleName, lang);
    return lang;
  } catch {
    LANG_LOADED.set(moduleName, null);
    return null;
  }
}

// ============================================================
// 数据结构
// ============================================================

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

export interface FindReferencesResult {
  /** 被引用的符号名 */
  symbol: string;
  /** 引用位置列表（行/列/上下文片段） */
  references: Array<{ line: number; column: number; context: string }>;
}

// ============================================================
// 主解析器
// ============================================================

/**
 * 基于 tree-sitter 的 AST 解析器。
 *
 * 支持从 TS/JS/Python/Java/Go/Rust 源码提取函数、类、导入、导出声明。
 * 若 tree-sitter 原生模块不可用（require 失败），自动降级为正则表达式提取，
 * 保证解析流程不中断。
 */
export class AstParser {
  /** 解析结果缓存：filePath → ParseResult，避免重复读取与解析 */
  private cache = new Map<string, ParseResult>();

  /**
   * 解析单个文件，命中缓存时直接返回缓存结果。
   *
   * @param filePath 文件的绝对或相对路径
   * @returns 该文件的 AST 解析结果
   */
  async parseFile(filePath: string): Promise<ParseResult> {
    const cached = this.cache.get(filePath);
    if (cached) return cached;

    const content = await fs.readFile(filePath, "utf-8");
    const result = this.parseContent(filePath, content);
    this.cache.set(filePath, result);
    return result;
  }

  /**
   * 解析已读取的文件内容（不做缓存）。
   *
   * @param filePath 文件路径，用于探测语言与加载对应语法
   * @param content 文件源码文本
   * @returns 该文件的 AST 解析结果
   */
  parseContent(filePath: string, content: string): ParseResult {
    const language = detectLanguage(filePath);
    const functions: SyntaxNode[] = [];
    const classes: SyntaxNode[] = [];
    const imports: SyntaxNode[] = [];
    const exports: SyntaxNode[] = [];

    const grammar = getGrammarForFile(filePath);

    if (grammar && Parser) {
      try {
        const parser = new Parser();
        parser.setLanguage(grammar);
        const tree = parser.parse(content);
        const rootNode = tree.rootNode;

        extractDeclarations(
          rootNode,
          content,
          filePath,
          functions,
          classes,
          imports,
          exports
        );
      } catch {
        // 解析失败则降级
      }
    }

    if (functions.length === 0 && classes.length === 0) {
      fallbackExtract(content, filePath, functions, classes, imports, exports);
    }

    return {
      filePath,
      language,
      functions,
      classes,
      imports,
      exports,
      lineCount: content.split("\n").length,
    };
  }

  /** 清空解析缓存（项目文件发生批量变更后调用） */
  clearCache(): void {
    this.cache.clear();
  }

  /** 使指定文件的缓存条目失效，下次解析将重新读取 */
  invalidate(filePath: string): void {
    this.cache.delete(filePath);
  }
}

// ============================================================
// Tree-sitter AST 遍历提取
// ============================================================

function extractDeclarations(
  node: any,
  content: string,
  filePath: string,
  functions: SyntaxNode[],
  classes: SyntaxNode[],
  imports: SyntaxNode[],
  exports: SyntaxNode[],
  depth = 0
): void {
  if (!node || !node.type) return;

  const nodeType = node.type as string;
  // 仅提取顶层声明（depth<=2），避免递归过深、噪音过多
  const isTopLevel = depth <= 2;

  if (isTopLevel) {
    if (
      nodeType === "function_declaration" ||
      nodeType === "method_definition" ||
      nodeType === "arrow_function"
    ) {
      const name = extractNodeName(node, content);
      functions.push({
        type: nodeType,
        name: name || "(anonymous)",
        startLine: node.startPosition.row + 1,
        endLine: node.endPosition.row + 1,
        startColumn: node.startPosition.column,
        endColumn: node.endPosition.column,
        children: [],
        text: extractNodeText(node, content),
      });
      return;
    }

    if (
      nodeType === "class_declaration" ||
      nodeType === "class_definition"
    ) {
      const name = extractNodeName(node, content);
      classes.push({
        type: nodeType,
        name: name || "(anonymous)",
        startLine: node.startPosition.row + 1,
        endLine: node.endPosition.row + 1,
        startColumn: node.startPosition.column,
        endColumn: node.endPosition.column,
        children: [],
        text: extractNodeText(node, content),
      });
    }

    if (
      nodeType === "import_statement" ||
      nodeType === "import_from_statement" ||
      nodeType === "import_declaration"
    ) {
      imports.push({
        type: nodeType,
        name: extractImportPath(node, content),
        startLine: node.startPosition.row + 1,
        endLine: node.endPosition.row + 1,
        startColumn: node.startPosition.column,
        endColumn: node.endPosition.column,
        children: [],
        text: content.slice(node.startIndex, node.endIndex),
      });
    }

    if (
      nodeType === "export_statement" ||
      nodeType === "export_default_declaration"
    ) {
      exports.push({
        type: nodeType,
        name: extractExportName(node, content),
        startLine: node.startPosition.row + 1,
        endLine: node.endPosition.row + 1,
        startColumn: node.startPosition.column,
        endColumn: node.endPosition.column,
        children: [],
        text: content.slice(node.startIndex, node.endIndex),
      });
    }
  }

  for (let i = 0; i < (node.childCount || 0); i++) {
    const child = node.child(i);
    if (child) {
      extractDeclarations(child, content, filePath, functions, classes, imports, exports, depth + 1);
    }
  }
}

function extractNodeName(node: any, content: string): string {
  for (let i = 0; i < (node.childCount || 0); i++) {
    const child = node.child(i);
    if (child && child.type === "identifier") {
      return content.slice(child.startIndex, child.endIndex);
    }
    if (child && child.type === "property_identifier") {
      return content.slice(child.startIndex, child.endIndex);
    }
  }
  return "";
}

function extractNodeText(node: any, content: string): string {
  return content.slice(node.startIndex, node.endIndex).slice(0, 500);
}

function extractImportPath(node: any, content: string): string {
  for (let i = 0; i < (node.childCount || 0); i++) {
    const child = node.child(i);
    if (child && child.type === "string") {
      return content.slice(child.startIndex + 1, child.endIndex - 1);
    }
  }
  return content.slice(node.startIndex, node.endIndex).slice(0, 100);
}

function extractExportName(node: any, content: string): string {
  for (let i = 0; i < (node.childCount || 0); i++) {
    const child = node.child(i);
    if (child && (child.type === "identifier" || child.type === "string")) {
      return content.slice(child.startIndex, child.endIndex);
    }
  }
  return content.slice(node.startIndex, node.endIndex).slice(0, 60);
}

// ============================================================
// 降级方案：正则表达式提取
// ============================================================

/**
 * 依据文件扩展名推断语言名称（typescript/javascript/python/...）。
 *
 * @param filePath 文件路径
 * @returns 语言标识字符串，未知时返回 "unknown"
 */
function detectLanguage(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  const map: Record<string, string> = {
    ".ts": "typescript",
    ".tsx": "typescript",
    ".js": "javascript",
    ".jsx": "javascript",
    ".py": "python",
    ".java": "java",
    ".go": "go",
    ".rs": "rust",
    ".json": "json",
    ".md": "markdown",
  };
  return map[ext] || "unknown";
}

/**
 * tree-sitter 不可用时的降级提取：按语言用正则匹配函数/类/导入。
 *
 * @param content 文件源码
 * @param filePath 文件路径（决定用哪套正则）
 * @param functions 输出：函数节点收集于此
 * @param classes 输出：类节点收集于此
 * @param imports 输出：导入节点收集于此
 * @param exports 输出：导出节点收集于此
 */
function fallbackExtract(
  content: string,
  filePath: string,
  functions: SyntaxNode[],
  classes: SyntaxNode[],
  imports: SyntaxNode[],
  exports: SyntaxNode[]
): void {
  const ext = path.extname(filePath).toLowerCase();
  const lines = content.split("\n");

  if ([".ts", ".tsx", ".js", ".jsx"].includes(ext)) {
    jsFallback(lines, functions, classes, imports, exports);
  } else if (ext === ".py") {
    pyFallback(lines, functions, classes, imports);
  } else if (ext === ".java") {
    javaFallback(lines, functions, classes, imports);
  } else if (ext === ".go") {
    goFallback(lines, functions, imports);
  }
}

function jsFallback(
  lines: string[],
  functions: SyntaxNode[],
  classes: SyntaxNode[],
  imports: SyntaxNode[],
  exports: SyntaxNode[]
): void {
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    const fnMatch = line.match(
      /(?:export\s+)?(?:async\s+)?function\s+(\w+)|(?:export\s+)?(?:const|let|var)\s+(\w+)\s*=\s*(?:async\s*)?\(/,
    );
    if (fnMatch) {
      const name = fnMatch[1] || fnMatch[2] || "(anonymous)";
      functions.push({
        type: "function",
        name,
        startLine: i + 1,
        endLine: i + 1,
        startColumn: 0,
        endColumn: line.length,
        children: [],
        text: line,
      });
    }
    const clsMatch = line.match(/(?:export\s+)?class\s+(\w+)/);
    if (clsMatch) {
      classes.push({
        type: "class",
        name: clsMatch[1],
        startLine: i + 1,
        endLine: i + 1,
        startColumn: 0,
        endColumn: line.length,
        children: [],
        text: line,
      });
    }
    if (line.startsWith("import ")) {
      imports.push({
        type: "import",
        name: line,
        startLine: i + 1,
        endLine: i + 1,
        startColumn: 0,
        endColumn: line.length,
        children: [],
        text: line,
      });
    }
    if (line.startsWith("export ")) {
      exports.push({
        type: "export",
        name: line,
        startLine: i + 1,
        endLine: i + 1,
        startColumn: 0,
        endColumn: line.length,
        children: [],
        text: line,
      });
    }
  }
}

function pyFallback(
  lines: string[],
  functions: SyntaxNode[],
  classes: SyntaxNode[],
  imports: SyntaxNode[]
): void {
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    const fnMatch = line.match(/^def\s+(\w+)/);
    if (fnMatch) {
      functions.push({
        type: "function",
        name: fnMatch[1],
        startLine: i + 1,
        endLine: i + 1,
        startColumn: 0,
        endColumn: line.length,
        children: [],
        text: line,
      });
    }
    const clsMatch = line.match(/^class\s+(\w+)/);
    if (clsMatch) {
      classes.push({
        type: "class",
        name: clsMatch[1],
        startLine: i + 1,
        endLine: i + 1,
        startColumn: 0,
        endColumn: line.length,
        children: [],
        text: line,
      });
    }
    if (line.startsWith("import ") || line.startsWith("from ")) {
      imports.push({
        type: "import",
        name: line,
        startLine: i + 1,
        endLine: i + 1,
        startColumn: 0,
        endColumn: line.length,
        children: [],
        text: line,
      });
    }
  }
}

function javaFallback(
  lines: string[],
  functions: SyntaxNode[],
  classes: SyntaxNode[],
  imports: SyntaxNode[]
): void {
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    const clsMatch = line.match(/(?:public\s+)?class\s+(\w+)/);
    if (clsMatch) {
      classes.push({
        type: "class",
        name: clsMatch[1],
        startLine: i + 1,
        endLine: i + 1,
        startColumn: 0,
        endColumn: line.length,
        children: [],
        text: line,
      });
    }
    const fnMatch = line.match(
      /(?:public|private|protected|static|\s)+[\w<>[\],\s]+\s+(\w+)\s*\([^)]*\)\s*(?:\{|throws)/,
    );
    if (fnMatch && line.indexOf(" class ") === -1) {
      functions.push({
        type: "method",
        name: fnMatch[1],
        startLine: i + 1,
        endLine: i + 1,
        startColumn: 0,
        endColumn: line.length,
        children: [],
        text: line,
      });
    }
    if (line.startsWith("import ")) {
      imports.push({
        type: "import",
        name: line,
        startLine: i + 1,
        endLine: i + 1,
        startColumn: 0,
        endColumn: line.length,
        children: [],
        text: line,
      });
    }
  }
}

function goFallback(
  lines: string[],
  functions: SyntaxNode[],
  imports: SyntaxNode[]
): void {
  let inImport = false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (line === "import (") {
      inImport = true;
      continue;
    }
    if (inImport && line === ")") {
      inImport = false;
      continue;
    }
    if (inImport) {
      imports.push({
        type: "import",
        name: line.replace(/"/g, "").trim(),
        startLine: i + 1,
        endLine: i + 1,
        startColumn: 0,
        endColumn: line.length,
        children: [],
        text: line,
      });
    }
    const fnMatch = line.match(/^func\s+(?:\([^)]*\)\s+)?(\w+)/);
    if (fnMatch) {
      functions.push({
        type: "function",
        name: fnMatch[1],
        startLine: i + 1,
        endLine: i + 1,
        startColumn: 0,
        endColumn: line.length,
        children: [],
        text: line,
      });
    }
    if (line.startsWith("import ")) {
      imports.push({
        type: "import",
        name: line.slice(7).replace(/"/g, "").trim(),
        startLine: i + 1,
        endLine: i + 1,
        startColumn: 0,
        endColumn: line.length,
        children: [],
        text: line,
      });
    }
  }
}

export const astParser = new AstParser();
