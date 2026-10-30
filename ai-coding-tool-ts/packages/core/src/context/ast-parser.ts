/**

 * AST Parser — 基于 tree-sitter 的代码语法树分析

 *

 * 支持语言: TypeScript/JavaScript, Python, Java, Go, Rust

 * 提供: 解析代码结构、查找函数/类定义、提取依赖关系

 */

import type { SyntaxNode, ParseResult, FindReferencesResult } from "./ast-parser-types";
export type { SyntaxNode, ParseResult, FindReferencesResult } from "./ast-parser-types";
import * as path from "path";

import { promises as fs } from "fs";



// tree-sitter 是带原生编译产物的依赖，未必能在所有运行环境（如纯浏览器、缺少预编译二进制的目标机）加载成功。

// 因此采用「延迟惰性 require + 失败兜底」策略：先尝试加载，失败则置 parserAvailable=false，后续流程自动降级到正则提取，保证解析不中断。

let Parser: any = null;

let parserAvailable = false;



try {

  Parser = require("tree-sitter");

  parserAvailable = true;

} catch {

  // tree-sitter 不可用时降级为纯文本分析

}



// 扩展名 → tree-sitter 语法模块包名 的映射。注意 .ts/.tsx 共用 typescript 语法（后者额外支持 JSX），由此决定调用哪个原生 grammar。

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



// 已成功 require 的语法模块缓存：避免每次解析都重新 require 原生模块（加载成本高且有副作用），按包名去重复用。

const LANG_LOADED = new Map<string, any>();



/**

 * 根据文件路径取对应的 tree-sitter 语法模块（带进程级缓存）。

 *

 * 逻辑：先查缓存；未命中则 require 对应包并缓存（含「加载失败→缓存为 null」以屏蔽重复报错）。

 * 若 tree-sitter 本身不可用、或扩展名无对应 grammar，返回 null，交由上层降级处理。

 *

 * @param filePath 文件路径，用于提取扩展名

 * @returns tree-sitter 语法对象，或 null

 */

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

    // 两步：① 探测语言 → 决定走哪套 grammar；② 收集四类声明（函数/类/导入/导出）。

    // 这是「无缓存」的纯解析工作单元，parseFile 在其外层套了缓存。

    const language = detectLanguage(filePath);

    const functions: SyntaxNode[] = [];

    const classes: SyntaxNode[] = [];

    const imports: SyntaxNode[] = [];

    const exports: SyntaxNode[] = [];



    const grammar = getGrammarForFile(filePath);



    // 主路径：tree-sitter 原生解析。grammar 与 Parser 同时存在才走此分支。

    if (grammar && Parser) {

      try {

        const parser = new Parser();

        parser.setLanguage(grammar);

        const tree = parser.parse(content);

        const rootNode = tree.rootNode;



        // 递归遍历语法树，把函数/类/导入/导出节点收集到对应数组

        extractDeclarations(rootNode, content, filePath, functions, classes, imports, exports);

      } catch {

        // 语法树解析异常（如源码非法、grammar 不匹配）时静默吞掉，交给下方降级逻辑

      }

    }



    // 降级触发条件：tree-sitter 未参与（无 grammar）或解析后没有拿到任何函数/类，

    // 说明主路径失效，改用按语言的正则兜底提取，至少给出符号骨架。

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

  depth = 0,

): void {

  if (!node || !node.type) return;



  const nodeType = node.type as string;

  // 仅提取顶层声明（depth<=2），避免递归过深、噪音过多。

  // 设计取舍：深层嵌套（如方法内的闭包/内部函数）通常不进入索引，只关心文件级符号，平衡召回与噪声。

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



    // 注意：上面函数分支命中后会直接 return，不再向下递归（避免把函数体内嵌套声明重复计入顶层）。

    // 类分支则不 return，允许继续下钻——这样类内的方法（method_definition）才能被递归捕获为独立函数节点。

    if (nodeType === "class_declaration" || nodeType === "class_definition") {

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



    if (nodeType === "export_statement" || nodeType === "export_default_declaration") {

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



  // 深度优先遍历语法树：对每个子节点递归，depth+1 控制向下钻取的层数（配合顶部的 depth<=2 限制）。

  for (let i = 0; i < (node.childCount || 0); i++) {

    const child = node.child(i);

    if (child) {

      extractDeclarations(

        child,

        content,

        filePath,

        functions,

        classes,

        imports,

        exports,

        depth + 1,

      );

    }

  }

}



/**

 * 从声明节点中提取「名字」。不同语言/写法的名字挂在子节点类型不同：

 * - identifier：普通函数名/类名，如 `function foo` 的 foo；

 * - property_identifier：对象方法或赋值式（如 `obj.method = () => {}`）的键名。

 * 优先返回首个命中的子节点文本；找不到则回退为空串（上层用 (anonymous) 填充）。

 */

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



/**
 * 从源码切片提取 AST 节点的原文文本，并截断到 500 字防止超长。
 * @param node tree-sitter 节点（含 startIndex / endIndex）
 * @param content 完整源文件文本
 * @returns 节点对应的源码片段（最多 500 字符）
 */
function extractNodeText(node: any, content: string): string {

  return content.slice(node.startIndex, node.endIndex).slice(0, 500);

}



/**
 * 提取 import 语句的模块路径：剥掉两侧引号后返回路径本身。
 * @param node import 语句节点
 * @param content 完整源文件文本
 * @returns 模块路径字符串（无引号）；未命中字符串字面量时返回截断的节点文本
 */
function extractImportPath(node: any, content: string): string {

  for (let i = 0; i < (node.childCount || 0); i++) {

    const child = node.child(i);

    if (child && child.type === "string") {

      // +1/-1 是为了剥掉路径两侧引号（" 或 '），只保留模块路径本身

      return content.slice(child.startIndex + 1, child.endIndex - 1);

    }

  }

  return content.slice(node.startIndex, node.endIndex).slice(0, 100);

}



/**
 * 提取 export 导出的标识符 / 字符串名。
 * @param node export 语句节点
 * @param content 完整源文件文本
 * @returns 导出名（identifier 或 string 字面量）；未命中时返回截断的节点文本
 */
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

  exports: SyntaxNode[],

): void {

  const ext = path.extname(filePath).toLowerCase();

  const lines = content.split("\n");



  // 按扩展名分派到对应语言的「行级正则」提取器。注意各语言的导出语义不同：

  // 例如 Python/Java/Go 没有 JS 那样的 export 概念，故这些分支不产出 exports。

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



/**
 * JS/TS 降级解析：正则从源码行提取函数/类/导入/导出，填充对应数组（tree-sitter 不可用时的兜底）。
 * @param lines 源码按行数组
 * @param functions 输出：收集到的函数节点
 * @param classes 输出：收集到的类节点
 * @param imports 输出：收集到的导入节点
 * @param exports 输出：收集到的导出节点
 */
function jsFallback(

  lines: string[],

  functions: SyntaxNode[],

  classes: SyntaxNode[],

  imports: SyntaxNode[],

  exports: SyntaxNode[],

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



/**
 * Python 降级解析：正则提取 def 函数与 import，填充对应数组（tree-sitter 不可用时的兜底）。
 * @param lines 源码按行数组
 * @param functions 输出：收集到的函数节点
 * @param classes 输出：收集到的类节点
 * @param imports 输出：收集到的导入节点
 * @param exports 输出：收集到的导出节点
 */
function pyFallback(

  lines: string[],

  functions: SyntaxNode[],

  classes: SyntaxNode[],

  imports: SyntaxNode[],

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



/**
 * Java 降级解析：正则提取 class 与 import，填充对应数组（tree-sitter 不可用时的兜底）。
 * @param lines 源码按行数组
 * @param functions 输出：收集到的函数节点
 * @param classes 输出：收集到的类节点
 * @param imports 输出：收集到的导入节点
 * @param exports 输出：收集到的导出节点
 */
function javaFallback(

  lines: string[],

  functions: SyntaxNode[],

  classes: SyntaxNode[],

  imports: SyntaxNode[],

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



/**
 * Go 降级解析：用 inImport 状态机处理块式 import ( ... ) 跨行导入，正则提取函数/导入，填充对应数组。
 * @param lines 源码按行数组
 * @param functions 输出：收集到的函数节点
 * @param imports 输出：收集到的导入节点
 */
function goFallback(lines: string[], functions: SyntaxNode[], imports: SyntaxNode[]): void {

  // 用 inImport 作为小型状态机标记：Go 的块式导入 `import ( ... )` 会跨多行，

  // 进入后逐行收集直至遇到闭合 `)`，借此把括号内每行都识别为 import。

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


