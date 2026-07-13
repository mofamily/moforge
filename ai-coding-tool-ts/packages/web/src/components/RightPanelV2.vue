<template>
  <aside class="right-panel-v2" :style="{ width: collapsed ? '0px' : width + 'px', minWidth: collapsed ? '0' : '200px' }">
    <div v-show="!collapsed" class="right-panel-inner">
      <div class="rp-header">
        <div class="rp-workspace-info">
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
            <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/>
          </svg>
          <span class="rp-ws-name">{{ taskName || "工作目录" }}</span>
        </div>
        <div class="rp-path">{{ workspacePath || "未设置" }}</div>
      </div>
      <div class="rp-body">
        <FileTree @file-click="$emit('fileClick', $event)" />
      </div>
    </div>
  </aside>
</template>

<script setup lang="ts">
import FileTree from "./FileTree.vue";

/**
 * RightPanelV2 —— V2 版右侧面板（文件浏览区）。
 * 职责：展示当前任务的工作目录信息，并内嵌 FileTree 文件树；
 * 支持折叠（宽度置 0）与自定义宽度。点击文件时向上透传 fileClick 事件。
 *
 * 关键 props：width（面板宽度）、collapsed（是否折叠）、taskName（任务名）、workspacePath（工作目录）。
 * 关键 emits：fileClick（点击文件节点时透传文件路径）。
 */
defineProps<{
  width: number;
  collapsed: boolean;
  taskName?: string;
  workspacePath?: string;
}>();

defineEmits<{
  fileClick: [filePath: string];
}>();
</script>

<style scoped>
.right-panel-v2 {
  display: flex;
  flex-direction: column;
  border-left: 1px solid var(--border);
  background: var(--bg-secondary);
  overflow: hidden;
  transition: width 0.05s;
  flex-shrink: 0;
}

.right-panel-inner {
  display: flex;
  flex-direction: column;
  height: 100%;
  overflow: hidden;
  width: 100%;
}

.rp-header {
  padding: 10px 12px;
  border-bottom: 1px solid var(--border);
  flex-shrink: 0;
}

.rp-workspace-info {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-bottom: 2px;
}

.rp-ws-name {
  font-size: 13px;
  font-weight: 600;
  color: var(--text-primary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.rp-path {
  font-size: 11px;
  color: var(--text-muted);
  font-family: "JetBrains Mono", monospace;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.rp-body {
  flex: 1;
  overflow: hidden;
}
</style>
