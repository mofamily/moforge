<template>
  <Teleport to="body">
    <div v-if="visible" class="wsp-overlay" @click.self="close">
      <div class="wsp-dialog">
        <div class="wsp-header">
          <span>选择工作目录</span>
          <button class="wsp-close" @click="close">X</button>
        </div>
        <div class="wsp-input-row">
          <DirectoryBrowser v-model="path" @confirm="confirm" />
        </div>
        <div v-if="path.trim()" class="wsp-trust-entry" @click.stop="openTrustedDirs">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
            <rect x="4" y="11" width="16" height="9" rx="2"/>
            <path d="M8 11V7a4 4 0 0 1 8 0v4"/>
          </svg>
          <span>管理此工作空间的受信任目录</span>
          <span class="wsp-trust-arrow">›</span>
        </div>
        <WorkspaceTrustedDirs v-model:visible="trustVisible" :workspace-path="path" />
        <div v-if="defaultPath" class="wsp-default" @click="useDefault">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
            <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/>
          </svg>
          <span>使用默认目录: {{ defaultPath }}</span>
        </div>
        <div class="wsp-actions">
          <button class="wsp-btn wsp-btn-cancel" @click="close">取消</button>
          <button class="wsp-btn wsp-btn-confirm" @click="confirm" :disabled="!path.trim()">确认</button>
        </div>
      </div>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
import { ref, watch } from "vue";
import DirectoryBrowser from "./DirectoryBrowser.vue";
import WorkspaceTrustedDirs from "./WorkspaceTrustedDirs.vue";

/**
 * WorkspacePicker —— 工作目录选择弹窗。
 * 职责：让用户手动输入目录路径或一键使用默认目录；确认后把路径回传给父组件。
 *
 * 关键 props：visible（是否显示）、defaultPath（默认目录）。
 * 关键 emits：close（关闭）、confirm（确认，透传路径）、useDefault（使用默认目录）。
 */
const props = defineProps<{
  visible: boolean;
  defaultPath: string;
}>();

const emit = defineEmits<{
  close: [];
  confirm: [path: string];
  useDefault: [];
  "update:visible": [value: boolean];
}>();

const path = ref(props.defaultPath || "");
/** #289：在新增工作空间时直接管理该工作空间的受信任目录（按选中的 path 归属）。 */
const trustVisible = ref(false);

// 每次弹窗打开时重置输入框为默认路径，避免残留上次输入。
// 不再兜底为 `/workspace`（本机不存在的容器占位路径）——为空即让用户显式输入。
watch(() => props.visible, (v) => {
  if (v) path.value = props.defaultPath || "";
  else trustVisible.value = false;
});

function openTrustedDirs() {
  if (!path.value.trim()) {
    return;
  }
  trustVisible.value = true;
}

/** 统一关闭出口：通知父组件关闭弹窗（v-model:visible 同步）。 */
function close() {
  emit("close");
  emit("update:visible", false);
}

/** 确认：trim 后非空才向上回传路径并关闭弹窗。 */
function confirm() {
  const p = path.value.trim();
  if (p) {
    emit("confirm", p);
    emit("update:visible", false);
  }
}

/** 使用默认目录：触发 useDefault 事件并关闭弹窗（由父组件决定实际写入的路径）。 */
function useDefault() {
  emit("useDefault");
  emit("update:visible", false);
}
</script>

<style scoped>
.wsp-overlay {
  position: fixed;
  inset: 0;
  background: rgba(0, 0, 0, 0.5);
  display: flex;
  align-items: center;
  justify-content: center;
  z-index: 1000;
}

.wsp-dialog {
  background: var(--bg-primary);
  border: 1px solid var(--border);
  border-radius: var(--radius-lg, 12px);
  width: 520px;
  max-width: 90vw;
  box-shadow: var(--shadow-card, 0 4px 24px rgba(0, 0, 0, 0.4));
}

.wsp-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 14px 16px;
  border-bottom: 1px solid var(--border);
  font-size: 14px;
  font-weight: 600;
  color: var(--text-primary);
}

.wsp-close {
  width: 24px;
  height: 24px;
  display: flex;
  align-items: center;
  justify-content: center;
  border: none;
  background: none;
  color: var(--text-muted);
  font-size: 14px;
  cursor: pointer;
  border-radius: 4px;
}

.wsp-close:hover {
  background: var(--bg-hover);
  color: var(--text-primary);
}

.wsp-input-row {
  padding: 16px;
}

.wsp-input {
  width: 100%;
  padding: 8px 12px;
  border: 1px solid var(--border);
  border-radius: var(--radius, 8px);
  background: var(--bg-input);
  color: var(--text-primary);
  font-size: 13px;
  outline: none;
  box-sizing: border-box;
}

.wsp-input:focus {
  border-color: var(--accent);
}

.wsp-trust-entry {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 0 16px 12px;
  padding: 8px 12px;
  border: 1px solid var(--border);
  border-radius: var(--radius, 8px);
  background: var(--bg-secondary);
  color: var(--text-secondary);
  font-size: 13px;
  cursor: pointer;
}
.wsp-trust-entry:hover { border-color: var(--accent); color: var(--text-primary); }
.wsp-trust-arrow { margin-left: auto; font-size: 16px; color: var(--text-muted); }

.wsp-default {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 0 16px 16px;
  padding: 8px 12px;
  border-radius: var(--radius, 8px);
  background: var(--bg-input);
  color: var(--text-secondary);
  font-size: 13px;
  cursor: pointer;
  transition: background 0.15s;
}

.wsp-default:hover {
  background: rgba(166, 227, 161, 0.08);
  color: var(--accent);
}

.wsp-actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  padding: 12px 16px;
  border-top: 1px solid var(--border);
}

.wsp-btn {
  padding: 7px 16px;
  border-radius: var(--radius, 6px);
  font-size: 13px;
  cursor: pointer;
  transition: background 0.15s;
  border: none;
}

.wsp-btn-cancel {
  background: var(--bg-input);
  color: var(--text-secondary);
}

.wsp-btn-cancel:hover {
  background: var(--bg-hover);
}

.wsp-btn-confirm {
  background: var(--accent);
  color: #1e1e2e;
  font-weight: 500;
}

.wsp-btn-confirm:hover {
  opacity: 0.9;
}

.wsp-btn-confirm:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}
</style>
