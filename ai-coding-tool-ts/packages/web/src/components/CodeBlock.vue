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

/** 纯前端正则语法高亮（非完整解析器，仅覆盖常见关键字/字面量），返回带 span 的 HTML */
function highlightCode(code: string, lang: string): string {
  const escaped = escapeHtml(code);

  const keywords = [
    "function", "const", "let", "var", "return", "if", "else", "for",
    "while", "class", "import", "export", "default", "from", "async",
    "await", "try", "catch", "throw", "new", "this", "extends", "interface",
    "type", "enum", "public", "private", "protected", "static", "void",
    "int", "string", "boolean", "number",
  ];

  let result = escaped;
  keywords.forEach((kw) => {
    const re = new RegExp(`\\b(${kw})\\b`, "g");
    result = result.replace(re, '<span class="kw">$1</span>');
  });

  result = result.replace(
    /("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|`(?:[^`\\]|\\.)*`)/g,
    '<span class="str">$1</span>'
  );

  result = result.replace(
    /(\/\/.*$)/gm,
    '<span class="cm">$1</span>'
  );

  result = result.replace(/\b(\d+\.?\d*)\b/g, '<span class="num">$1</span>');

  return result;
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
</style>
