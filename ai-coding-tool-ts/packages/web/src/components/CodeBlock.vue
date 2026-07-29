<template>
  <div class="code-block-container">
    <div v-for="(block, idx) in parsedBlocks" :key="idx" class="code-section">
      <div v-if="block.type === 'text'" class="text-block" v-html="block.content"></div>
      <div v-else class="code-block">
        <div class="code-header">
          <span class="code-lang">{{ block.language || "code" }}</span>
          <button class="copy-button" @click="copyCode(block.code)">复制</button>
        </div>
        <pre><code v-html="highlightCode(block.code, block.language)"></code></pre>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
/**
 * 代码块组件 — 将含 Markdown 围栏（```lang ... ```）的原始文本解析为
 * 文本段与代码段，并对代码做轻量正则高亮（关键字/字符串/注释/数字）。
 *
 * props：
 * - content: string 待渲染的原始文本（可能包含多个代码围栏）。
 * 本组件无 emits。
 */
import { computed } from "vue";

const props = defineProps<{ content: string }>();

interface CodeBlock {
  type: "code";
  language: string;
  code: string;
}

interface TextBlock {
  type: "text";
  content: string;
}

// 解析：用围栏正则切分文本/代码段，文本段先转义再换行转 <br> 防止 XSS
const parsedBlocks = computed(() => {
  const blocks: (CodeBlock | TextBlock)[] = [];
  const regex = /```(\w*)\n?([\s\S]*?)```/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = regex.exec(props.content)) !== null) {
    if (match.index > lastIndex) {
      const text = props.content.slice(lastIndex, match.index).trim();
      if (text) {
        blocks.push({
          type: "text",
          content: escapeHtml(text).replace(/\n/g, "<br>"),
        });
      }
    }
    blocks.push({
      type: "code",
      language: match[1] || "text",
      code: match[2].trim(),
    });
    lastIndex = regex.lastIndex;
  }

  if (lastIndex < props.content.length) {
    const text = props.content.slice(lastIndex).trim();
    if (text) {
      blocks.push({
        type: "text",
        content: escapeHtml(text).replace(/\n/g, "<br>"),
      });
    }
  }

  return blocks;
});

/** 将 HTML 特殊字符转义，避免注入 */
function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

/**
 * 纯前端零依赖语法高亮（单遍 tokenizer）。
 *
 * 相比早期「逐类正则 replace」的实现，这里用一条组合正则一次扫描，按 comment → string →
 * number → keyword → 函数名 的优先级切分，避免了「字符串/注释里的关键字被误高亮」以及
 * 「先包了 <span> 再被后一条正则二次替换」的嵌套破坏问题。覆盖 JS/TS/Java/Python/Go/Shell
 * 常见语法：行注释(// 和 #)、块注释、单/双/反引号字符串、数字、关键字、布尔/null、函数调用名。
 */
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

function highlightCode(code: string, _lang: string): string {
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

async function copyCode(code: string) {
  try {
    await navigator.clipboard.writeText(code);
  } catch {
    // fallback for environments without clipboard API
  }
}
</script>

<style scoped>
.code-block-container {
  font-size: 14px;
}

.text-block {
  margin-bottom: 12px;
  line-height: 1.6;
}

.code-block {
  margin: 8px 0 12px;
  border: 1px solid var(--border);
  border-radius: var(--radius);
  overflow: hidden;
}

.code-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 6px 12px;
  background: var(--bg-input);
  border-bottom: 1px solid var(--border);
}

.code-lang {
  font-size: 11px;
  color: var(--text-muted);
  text-transform: uppercase;
  font-weight: 600;
}

.copy-button {
  background: none;
  border: 1px solid var(--border);
  color: var(--text-secondary);
  font-size: 11px;
  padding: 2px 8px;
  border-radius: 4px;
  cursor: pointer;
  transition: background var(--transition);
}

.copy-button:hover {
  background: var(--bg-tertiary);
}

pre {
  padding: 12px;
  margin: 0;
  overflow-x: auto;
  background: var(--bg-secondary);
}

code {
  font-family: var(--font-mono);
  font-size: 13px;
  line-height: 1.5;
  color: var(--text-primary);
}

:deep(.kw) { color: #cba6f7; }
:deep(.str) { color: #a6e3a1; }
:deep(.cm) { color: #6c7086; font-style: italic; }
:deep(.num) { color: #fab387; }
:deep(.lit) { color: #f38ba8; }
:deep(.fn) { color: #89b4fa; }
</style>
