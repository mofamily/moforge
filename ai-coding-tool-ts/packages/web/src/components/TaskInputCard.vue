<template>
  <div class="task-card" :class="{ focused: isFocused }">
    <div class="card-editor">
      <textarea
        ref="editorRef"
        v-model="content"
        class="card-textarea"
        :placeholder="placeholder"
        :rows="1"
        @focus="isFocused = true"
        @blur="isFocused = false"
        @keydown="handleKeydown"
        @input="autoResize"
      />
    </div>
    <div class="card-toolbar">
      <div class="toolbar-left">
        <button class="toolbar-btn" title="添加附件" @click="$emit('attach')">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>
        </button>
        <button class="toolbar-btn" title="引用文件" @click="$emit('reference')">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="10"/><line x1="8" y1="12" x2="16" y2="12"/></svg>
        </button>
        <button class="toolbar-btn" title="调用技能" @click="$emit('skill')">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><polyline points="4 17 10 11 4 5"/><line x1="12" y1="19" x2="20" y2="19"/></svg>
        </button>
      </div>
      <div class="toolbar-right">
        <ModelSelector v-if="models.length" :model-id="modelId" :models="models" @select="(v: string) => emit('update:modelId', v)" />
        <div class="toolbar-divider" />
        <WorkspaceIndicator :path="workspacePath" :clickable="!workspaceReadonly" @click="workspaceReadonly ? undefined : $emit('pickWorkspace')" />
        <button
          class="send-btn"
          :class="{ ready: content.trim() || running }"
          :disabled="!content.trim() && !running"
          @click="running ? $emit('stop') : $emit('send', content)"
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><line x1="12" y1="19" x2="12" y2="5"/><polyline points="5 12 12 5 19 12"/></svg>
        </button>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, nextTick } from "vue";
import ModelSelector from "./ModelSelector.vue";
import WorkspaceIndicator from "./WorkspaceIndicator.vue";

/** 模型选项 */
interface ModelOption { id: string; name: string; }

/**
 * 任务输入卡片 — V2 聊天区的输入区：自动增高文本域 + 工具栏（附件/引用/技能/
 * 模型选择/工作区）+ 发送或停止按钮。Enter 发送、Shift+Enter 换行。
 *
 * props：modelId / models / workspacePath / running / placeholder（均为可选）。
 * emits：send（内容）、stop、attach、reference、skill、pickWorkspace、update:modelId。
 * 通过 defineExpose 暴露 content 与 focus 供父组件访问。
 */
defineProps<{
  modelId?: string;
  models?: ModelOption[];
  workspacePath?: string;
  workspaceReadonly?: boolean;
  running?: boolean;
  placeholder?: string;
}>();

const emit = defineEmits<{
  send: [content: string];
  stop: [];
  attach: [];
  reference: [];
  skill: [];
  pickWorkspace: [];
  "update:modelId": [value: string];
}>();

const content = ref("");
const isFocused = ref(false);
const editorRef = ref<HTMLTextAreaElement>();

// 输入时按内容高度自动增高，最高 360px 后滚动
function autoResize() {
  nextTick(() => {
    const el = editorRef.value;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = Math.min(el.scrollHeight, 360) + "px";
  });
}

// Enter 发送并清空（Shift+Enter 换行）；发送后复位高度
function handleKeydown(e: KeyboardEvent) {
  if (e.key === "Enter" && !e.shiftKey) {
    e.preventDefault();
    if (content.value.trim()) {
      emit("send", content.value);
      content.value = "";
      nextTick(() => { if (editorRef.value) editorRef.value.style.height = "auto"; });
    }
  }
}

defineExpose({ content, focus: () => editorRef.value?.focus() });
</script>

<style scoped>
.task-card {
  background: var(--bg-card);
  border: 1px solid var(--border);
  border-radius: 14px;
  padding: 16px 18px 8px;
  width: 100%;
  max-width: 680px;
  transition: border-color 0.25s, box-shadow 0.25s;
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.15);
}

.task-card.focused {
  border-color: var(--accent);
  box-shadow: 0 0 0 2px rgba(166, 227, 161, 0.18), 0 2px 12px rgba(0, 0, 0, 0.2);
}

.card-editor {
  margin-bottom: 8px;
}

.card-textarea {
  width: 100%;
  min-height: 48px;
  max-height: 360px;
  background: transparent;
  border: none;
  outline: none;
  resize: none;
  color: var(--text-primary);
  font-size: 15px;
  line-height: 1.65;
  font-family: var(--font-sans);
}

.card-textarea::placeholder {
  color: var(--text-muted);
  opacity: 0.6;
}

.card-toolbar {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding-top: 6px;
  border-top: 1px solid rgba(205, 214, 244, 0.06);
}

.toolbar-left,
.toolbar-right {
  display: flex;
  align-items: center;
  gap: 2px;
}

.toolbar-btn {
  width: 30px;
  height: 30px;
  border-radius: 7px;
  background: transparent;
  border: none;
  color: var(--text-muted);
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  transition: background 0.12s, color 0.12s;
}

.toolbar-btn:hover {
  background: rgba(205, 214, 244, 0.06);
  color: var(--text-primary);
}

.toolbar-divider {
  width: 1px;
  height: 18px;
  background: var(--border);
  margin: 0 6px;
}

.send-btn {
  width: 34px;
  height: 34px;
  border-radius: 50%;
  border: none;
  background: #2a2d3a;
  color: var(--text-muted);
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  transition: background 0.2s, color 0.2s, transform 0.15s, box-shadow 0.2s;
  flex-shrink: 0;
}

.send-btn.ready {
  background: var(--accent);
  color: #1e1e2e;
  box-shadow: 0 2px 8px rgba(166, 227, 161, 0.3);
}

.send-btn:hover:not(:disabled) {
  transform: scale(1.06);
}

.send-btn:disabled {
  cursor: not-allowed;
  opacity: 0.4;
}
</style>
