<template>
  <div class="fcl-list">
    <div
      v-for="f in files"
      :key="f.path"
      class="fcl-row"
      :class="'st-' + f.status"
      :title="f.path"
      @click="$emit('select', f.path)"
    >
      <span class="fcl-status">{{ statusLabel(f.status) }}</span>
      <div class="fcl-path">
        <div class="fcl-name">{{ basename(f.path) }}</div>
        <div class="fcl-dir" v-if="dirname(f.path)">{{ dirname(f.path) }}</div>
      </div>
      <span class="fcl-count" v-if="f.additions || f.deletions">
        <span class="add">+{{ f.additions }}</span>
        <span class="del">-{{ f.deletions }}</span>
      </span>
    </div>
    <div v-if="!files.length" class="fcl-empty">无文件变更</div>
  </div>
</template>

<script setup lang="ts">
/**
 * FileChangeList —— 变更记录 master 视图的「文件列表」。
 * 渲染可滚动文件清单：状态徽标(M/A/D/R/?) + 文件名 + 相对路径 + ±行数；
 * 点击某一行上抛 select(文件路径)，由父组件触发单文件 diff 懒加载。
 */
import type { FileChangeLite, FileStatus } from "../stores/project";

const props = defineProps<{ files: FileChangeLite[] }>();
defineEmits<{ select: [file: string] }>();

function basename(p: string) {
  const i = Math.max(p.lastIndexOf("/"), p.lastIndexOf("\\"));
  return i >= 0 ? p.slice(i + 1) : p;
}
function dirname(p: string) {
  const i = Math.max(p.lastIndexOf("/"), p.lastIndexOf("\\"));
  return i >= 0 ? p.slice(0, i) : "";
}
function statusLabel(s: FileStatus) {
  return ({ M: "M", A: "A", D: "D", R: "R", "??": "?" } as Record<FileStatus, string>)[s];
}
</script>

<style scoped>
.fcl-list {
  display: flex;
  flex-direction: column;
  gap: 2px;
  max-height: 340px;
  overflow: auto;
}

.fcl-row {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 8px;
  border-radius: 6px;
  cursor: pointer;
  transition: background 0.15s;
}

.fcl-row:hover {
  background: var(--bg-input);
}

.fcl-status {
  flex-shrink: 0;
  width: 18px;
  height: 18px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-size: 11px;
  font-weight: 700;
  border-radius: 4px;
  font-family: var(--font-mono);
}

.st-M .fcl-status { background: rgba(249, 226, 175, 0.18); color: #f9e2af; }
.st-A .fcl-status { background: rgba(166, 227, 161, 0.18); color: var(--success); }
.st-D .fcl-status { background: rgba(243, 139, 168, 0.18); color: var(--danger); }
.st-R .fcl-status { background: rgba(203, 166, 247, 0.18); color: #cba6f7; }
.st-\?\? .fcl-status { background: rgba(137, 180, 250, 0.18); color: var(--accent); }

.fcl-path {
  flex: 1;
  min-width: 0;
}

.fcl-name {
  font-size: 12px;
  color: var(--text-primary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.fcl-dir {
  font-size: 10px;
  color: var(--text-muted);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.fcl-count {
  flex-shrink: 0;
  font-size: 10px;
  font-family: var(--font-mono);
  display: flex;
  gap: 4px;
}

.fcl-count .add { color: var(--success); }
.fcl-count .del { color: var(--danger); }

.fcl-empty {
  font-size: 12px;
  color: var(--text-muted);
  padding: 8px 0;
}
</style>
