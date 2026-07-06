<template>
  <div class="code-editor-panel">
    <div v-if="!compact" class="ce-header">
      <span class="ce-title">{{ fileName }}</span>
      <span class="ce-language">{{ language }}</span>
      <button class="ce-close" @click="$emit('close')">X</button>
    </div>
    <div class="ce-body" ref="editorContainer"></div>
  </div>
</template>

<script setup lang="ts">
import { ref, watch, onMounted, onBeforeUnmount, nextTick } from "vue";
import * as monaco from "monaco-editor";

const props = withDefaults(defineProps<{
  filePath: string;
  content: string;
  compact?: boolean;
}>(), {
  compact: false,
});

const emit = defineEmits<{
  close: [];
  change: [content: string];
}>();

const editorContainer = ref<HTMLElement>();
let editor: monaco.editor.IStandaloneCodeEditor | null = null;

const fileName = ref("");
const language = ref("plaintext");

const LANG_MAP: Record<string, string> = {
  ts: "typescript",
  tsx: "typescript",
  js: "javascript",
  jsx: "javascript",
  json: "json",
  html: "html",
  css: "css",
  scss: "scss",
  less: "less",
  md: "markdown",
  py: "python",
  java: "java",
  go: "go",
  rs: "rust",
  c: "c",
  cpp: "cpp",
  h: "c",
  hpp: "cpp",
  sh: "shell",
  bash: "shell",
  zsh: "shell",
  yml: "yaml",
  yaml: "yaml",
  sql: "sql",
  vue: "html",
  svelte: "html",
  toml: "ini",
  ini: "ini",
  dockerfile: "dockerfile",
  makefile: "plaintext",
  gradle: "groovy",
  proto: "protobuf",
  xml: "xml",
};

function detectLanguage(path: string): string {
  const lower = path.toLowerCase();
  for (const [ext, lang] of Object.entries(LANG_MAP)) {
    if (lower.endsWith("." + ext)) return lang;
    if (lower.includes(ext)) return lang;
  }
  return "plaintext";
}

function extractFileName(path: string): string {
  const parts = path.replace(/\\/g, "/").split("/");
  return parts[parts.length - 1] || path;
}

onMounted(async () => {
  fileName.value = extractFileName(props.filePath);
  language.value = detectLanguage(props.filePath);

  await nextTick();
  if (!editorContainer.value) return;

  editor = monaco.editor.create(editorContainer.value, {
    value: props.content,
    language: language.value,
    theme: "vs-dark",
    automaticLayout: true,
    readOnly: false,
    minimap: { enabled: true },
    fontSize: 13,
    lineNumbers: "on",
    scrollBeyondLastLine: false,
    wordWrap: "off",
    tabSize: 2,
    renderWhitespace: "selection",
    bracketPairColorization: { enabled: true },
  });

  editor.onDidChangeModelContent(() => {
    if (editor) {
      emit("change", editor.getValue());
    }
  });
});

watch(
  () => props.filePath,
  (newPath) => {
    if (editor) {
      fileName.value = extractFileName(newPath);
      const lang = detectLanguage(newPath);
      language.value = lang;
      const model = editor.getModel();
      if (model) {
        monaco.editor.setModelLanguage(model, lang);
      }
      editor.setValue(props.content);
    }
  }
);

watch(
  () => props.content,
  (newContent) => {
    if (editor && newContent !== editor.getValue()) {
      editor.setValue(newContent);
    }
  }
);

onBeforeUnmount(() => {
  editor?.dispose();
});
</script>

<style scoped>
.code-editor-panel {
  display: flex;
  flex-direction: column;
  background: var(--bg-primary);
  border-left: 1px solid var(--border);
  overflow: hidden;
  min-width: 320px;
}

.ce-header {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 12px;
  border-bottom: 1px solid var(--border);
  background: var(--bg-secondary);
  flex-shrink: 0;
}

.ce-title {
  font-size: 13px;
  font-weight: 500;
  color: var(--text-primary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ce-language {
  font-size: 11px;
  color: var(--text-muted);
  background: var(--bg-input);
  padding: 1px 6px;
  border-radius: 3px;
}

.ce-close {
  margin-left: auto;
  background: none;
  border: none;
  color: var(--text-muted);
  cursor: pointer;
  font-size: 14px;
  padding: 2px 6px;
  border-radius: 3px;
}

.ce-close:hover {
  background: var(--bg-input);
  color: var(--text-primary);
}

.ce-body {
  flex: 1;
  overflow: hidden;
}
</style>
