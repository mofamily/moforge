/**
 * 纯前端零依赖语法高亮（单遍 tokenizer）—— #76 抽出的共享工具。
 *
 * 相比早期「逐类正则 replace」的实现，这里用一条组合正则一次扫描，按 comment → string →
 * number → keyword → 函数名 的优先级切分，避免了「字符串/注释里的关键字被误高亮」以及
 * 「先包了 <span> 再被后一条正则二次替换」的嵌套破坏问题。覆盖 JS/TS/Java/Python/Go/Shell
 * 常见语法：行注释(// 和 #)、块注释、单/双/反引号字符串、数字、关键字、布尔/null、函数调用名。
 *
 * 输出为带 <span class="cm|str|num|kw|lit|fn"> 的 HTML 字符串（已转义），供 v-html 渲染。
 * 调用方需自备对应 CSS 类（AgentActivity.vue scoped 样式 / main-v3.css 的 .markdown-body .code-block）。
 */

/** 将 HTML 特殊字符转义，避免注入 */
export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

const HL_KEYWORDS = new Set([
  // 通用
  "function", "func", "const", "let", "var", "return", "if", "elif", "else",
  "for", "while", "do", "switch", "case", "break", "continue", "class",
  "import", "export", "default", "from", "as", "async", "await", "try",
  "catch", "except", "finally", "throw", "raise", "new", "this", "self",
  "extends", "implements", "interface", "type", "enum", "struct", "public",
  "private", "protected", "static", "final", "abstract", "void", "package",
  "def", "lambda", "yield", "with", "in", "is", "not", "and", "or", "of",
  "int", "float", "string", "str", "bool", "boolean", "number", "double",
  "long", "char", "byte", "map", "list", "dict", "set", "go", "defer", "chan",
]);

const HL_LITERALS = new Set(["true", "false", "null", "nil", "None", "True", "False", "undefined", "NaN"]);

/** 组合词法正则（有序 alternation）：块注释 | 行注释 | 三种字符串 | 数字 | 标识符 */
const HL_TOKEN_RE =
  /(\/\*[\s\S]*?\*\/)|(\/\/[^\n]*|#[^\n]*)|("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|`(?:[^`\\]|\\.)*`)|(\b\d[\d_]*\.?\d*(?:[eE][+-]?\d+)?\b)|([A-Za-z_$][\w$]*)/g;

/**
 * 对一段源码做语法高亮，返回转义后的 HTML。
 *
 * @param code 源码文本
 * @param lang 语言名（当前实现为通用词法，暂不按语言分支；保留参数以便后续扩展）
 */
export function highlightCode(code: string, _lang?: string): string {
  let out = "";
  let last = 0;
  let m: RegExpExecArray | null;
  HL_TOKEN_RE.lastIndex = 0;
  while ((m = HL_TOKEN_RE.exec(code)) !== null) {
    // 输出上一 token 到本 token 之间的原样文本（转义）
    if (m.index > last) out += escapeHtml(code.slice(last, m.index));
    const [full, block, line, strv, num, ident] = m;
    if (block || line) {
      out += `<span class="cm">${escapeHtml(full)}</span>`;
    } else if (strv) {
      out += `<span class="str">${escapeHtml(full)}</span>`;
    } else if (num) {
      out += `<span class="num">${escapeHtml(full)}</span>`;
    } else if (ident) {
      if (HL_KEYWORDS.has(ident)) out += `<span class="kw">${ident}</span>`;
      else if (HL_LITERALS.has(ident)) out += `<span class="lit">${ident}</span>`;
      else {
        // 函数调用名：标识符后紧跟 '('
        const after = code[m.index + full.length];
        out += after === "(" ? `<span class="fn">${ident}</span>` : escapeHtml(ident);
      }
    } else {
      out += escapeHtml(full);
    }
    last = m.index + full.length;
  }
  if (last < code.length) out += escapeHtml(code.slice(last));
  return out;
}

/**
 * 按文件路径扩展名推断语言名（供高亮/Diff 着色使用；当前通用词法不区分语言，主要供语义标注）。
 */
export function langByPath(path: string): string {
  const p = (path || "").toLowerCase();
  if (p.endsWith(".ts") || p.endsWith(".tsx")) return "typescript";
  if (p.endsWith(".js") || p.endsWith(".jsx") || p.endsWith(".mjs") || p.endsWith(".cjs")) return "javascript";
  if (p.endsWith(".vue")) return "vue";
  if (p.endsWith(".java")) return "java";
  if (p.endsWith(".py")) return "python";
  if (p.endsWith(".go")) return "go";
  if (p.endsWith(".rs")) return "rust";
  if (p.endsWith(".json")) return "json";
  if (p.endsWith(".css") || p.endsWith(".scss") || p.endsWith(".less")) return "css";
  if (p.endsWith(".html") || p.endsWith(".htm")) return "html";
  if (p.endsWith(".md")) return "markdown";
  if (p.endsWith(".sh") || p.endsWith(".bash")) return "shell";
  if (p.endsWith(".sql")) return "sql";
  if (p.endsWith(".yml") || p.endsWith(".yaml")) return "yaml";
  return "text";
}
