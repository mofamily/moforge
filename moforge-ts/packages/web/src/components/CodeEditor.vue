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

/**
 * CodeEditor —— 基于 Monaco Editor 的文件编辑器封装。
 * 职责：按文件扩展名自动识别语言、渲染只读/编辑态代码；支持开始编辑、保存（回传内容）、取消（还原）；
 * 内容或路径变化后与外部 props 双向同步。compact 模式下默认只读，需显式 startEdit 进入编辑。
 *
 * 关键 props：filePath（文件路径）、content（文件内容）、compact（是否紧凑只读模式）。
 * 关键 emits：close（关闭）、change（内容变更）、save（保存，透传路径与内容）。
 */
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
  save: [path: string, content: string];
}>();

const editorContainer = ref<HTMLElement>();
let editor: monaco.editor.IStandaloneCodeEditor | null = null;

const fileName = ref("");
const language = ref("plaintext");
const isEditing = ref(false);
const originalContent = ref("");

/** 文件扩展名到 Monaco 语言 id 的映射表。 */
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

/** 从路径推断 Monaco 语言 id（先匹配后缀，再兜底 contains 匹配，最后回退 plaintext）。 */
function detectLanguage(path: string): string {
  const lower = path.toLowerCase();
  for (const [ext, lang] of Object.entries(LANG_MAP)) {
    if (lower.endsWith("." + ext)) return lang;
    if (lower.includes(ext)) return lang;
  }
  return "plaintext";
}

/** 从路径末段提取文件名（兼容反斜杠路径）。 */
function extractFileName(path: string): string {
  const parts = path.replace(/\\/g, "/").split("/");
  return parts[parts.length - 1] || path;
}

onMounted(async () => {
  fileName.value = extractFileName(props.filePath);
  language.value = detectLanguage(props.filePath);
  originalContent.value = props.content;

  await nextTick();
  if (!editorContainer.value) return;

  editor = monaco.editor.create(editorContainer.value, {
    value: props.content,
    language: language.value,
    theme: "vs-dark",
    automaticLayout: true,
    readOnly: props.compact && !isEditing.value,
    minimap: { enabled: true },
    fontSize: 13,
    lineNumbers: "on",
    scrollBeyondLastLine: false,
    wordWrap: "off",
    tabSize: 2,
    renderWhitespace: "selection",
    bracketPairColorization: { enabled: true },
  });

  // 兜底：若初始创建的值与实际传入不一致，强制同步一次。
  if (editor.getValue() !== props.content) {
    editor.setValue(props.content);
  }

  // 编辑器内容变化即向上 emit change，供父组件实时保存/回写。
  editor.onDidChangeModelContent(() => {
    if (editor) {
      emit("change", editor.getValue());
    }
  });
});

// 路径变化：重建文件名/语言并重置模型内容与语言。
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

// 外部内容变化：仅在确实不同步时才 setValue，避免打断用户光标。
watch(
  () => props.content,
  (newContent) => {
    if (editor && newContent !== editor.getValue()) {
      editor.setValue(newContent);
    }
  }
);

/** 进入编辑态：记录原始内容并解除只读。 */
function startEdit() {
  isEditing.value = true;
  originalContent.value = props.content;
  if (editor) {
    editor.updateOptions({ readOnly: false });
  }
}

/** 保存：回传路径与当前内容，并回到只读态。 */
function handleSave() {
  if (editor) {
    const content = editor.getValue();
    emit("save", props.filePath, content);
    originalContent.value = content;
    isEditing.value = false;
    editor.updateOptions({ readOnly: true });
  }
}

/** 取消编辑：还原到进入编辑前的原始内容并回到只读态。 */
function cancelEdit() {
  isEditing.value = false;
  if (editor) {
    editor.setValue(originalContent.value);
    editor.updateOptions({ readOnly: true });
  }
}

// 卸载时释放 Monaco 实例，防止内存泄漏。
onBeforeUnmount(() => {
  editor?.dispose();
});

defineExpose({ isEditing, startEdit, handleSave, cancelEdit });
</script>

<style scoped>
.code-editor-panel {
  display: flex;
  flex-direction: column;
  flex: 1;
  min-height: 0;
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
  flex-wrap: nowrap;
  min-width: 0;
}

.ce-title {
  font-size: 13px;
  font-weight: 500;
  color: var(--text-primary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  flex-shrink: 1;
  min-width: 0;
}

.ce-language {
  font-size: 11px;
  color: var(--text-muted);
  background: var(--bg-input);
  padding: 1px 6px;
  border-radius: 3px;
  flex-shrink: 0;
}

.ce-actions {
  display: flex;
  gap: 4px;
  margin-left: auto;
  margin-right: 4px;
  flex-shrink: 0;
}

.ce-header-compact .ce-close {
  margin-left: 0;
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
  flex-shrink: 0;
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
