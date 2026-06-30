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
  type: string;
  name: string;
  startLine: number;
  endLine: number;
  startColumn: number;
  endColumn: number;
  children: SyntaxNode[];
  text: string;
}

export interface ParseResult {
  filePath: string;
  language: string;
  functions: SyntaxNode[];
  classes: SyntaxNode[];
  imports: SyntaxNode[];
  exports: SyntaxNode[];
  lineCount: number;
  error?: string;
}

export interface FindReferencesResult {
  symbol: string;
  references: Array<{ line: number; column: number; context: string }>;
}

// ============================================================
// 主解析器
// ============================================================

export class AstParser {
  private cache = new Map<string, ParseResult>();

  async parseFile(filePath: string): Promise<ParseResult> {
    const cached = this.cache.get(filePath);
    if (cached) return cached;

    const content = await fs.readFile(filePath, "utf-8");
    const result = this.parseContent(filePath, content);
    this.cache.set(filePath, result);
    return result;
  }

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

  clearCache(): void {
    this.cache.clear();
  }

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
