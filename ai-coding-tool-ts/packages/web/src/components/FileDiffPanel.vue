<template>
  <div class="fdp">
    <div class="fdp-head">
      <button class="fdp-back" @click="$emit('back')">‹ 返回列表</button>
      <span class="fdp-name" :title="file">{{ basename(file) }}</span>
      <span class="fdp-dir" v-if="dirname(file)">{{ dirname(file) }}</span>
    </div>
    <div class="fdp-body">
      <div v-if="loading" class="fdp-loading">加载中…</div>
      <DiffViewer v-else :diff-content="diff || undefined" @close="$emit('back')" />
    </div>
  </div>
</template>

<script setup lang="ts">
/**
 * FileDiffPanel —— 变更记录 detail 视图：文件名头 + 返回按钮 + DiffViewer 全高展示单文件 diff。
 * 数据由父组件（ChangeRecord）在用户点击文件后懒加载并传入，本组件仅做展示与返回交互。
 */
import DiffViewer from "./DiffViewer.vue";

const props = defineProps<{
  file: string;
  diff: string | null;
  loading?: boolean;
}>();

defineEmits<{ back: [] }>();

function basename(p: string) {
  const i = Math.max(p.lastIndexOf("/"), p.lastIndexOf("\\"));
  return i >= 0 ? p.slice(i + 1) : p;
}
function dirname(p: string) {
  const i = Math.max(p.lastIndexOf("/"), p.lastIndexOf("\\"));
  return i >= 0 ? p.slice(0, i) : "";
}
</script>

<style scoped>
.fdp {
  display: flex;
  flex-direction: column;
  height: 340px;
}

.fdp-head {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 4px;
  flex-shrink: 0;
  border-bottom: 1px solid var(--border);
}

.fdp-back {
  flex-shrink: 0;
  font-size: 11px;
  padding: 2px 8px;
  border: 1px solid var(--border);
  border-radius: 4px;
  background: var(--bg-input);
  color: var(--text-secondary);
  cursor: pointer;
}

.fdp-back:hover {
  border-color: var(--accent);
  color: var(--text-primary);
}

.fdp-name {
  font-size: 12px;
  font-weight: 600;
  color: var(--text-primary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.fdp-dir {
  font-size: 10px;
  color: var(--text-muted);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.fdp-body {
  flex: 1;
  min-height: 0;
  margin-top: 6px;
}

.fdp-loading {
  display: flex;
  align-items: center;
  justify-content: center;
  height: 100%;
  color: var(--text-muted);
  font-size: 12px;
}
</style>
