<template>
  <div class="file-tree-node" :style="{ paddingLeft: depth * 16 + 8 + 'px' }">
    <div
      class="ftn-row"
      :class="{ selected: projectStore.selectedFile === file.path }"
      @click="handleClick"
    >
      <span v-if="file.type === 'directory'" class="ftn-arrow" :class="{ expanded: file.expanded }">
        >
      </span>
      <span v-else class="ftn-arrow-placeholder"></span>
      <span class="ftn-icon">{{ file.type === "directory" ? "D" : "F" }}</span>
      <span class="ftn-name" :title="file.path">{{ file.name }}</span>
    </div>
    <template v-if="file.type === 'directory' && file.expanded && file.children">
      <FileTreeNode
        v-for="child in file.children"
        :key="child.path"
        :file="child"
        :depth="depth + 1"
      />
    </template>
  </div>
</template>

<script setup lang="ts">
/**
 * FileTreeNode — 文件树递归节点（展示型组件）。
 *
 * 组件职责：渲染单个文件 / 目录节点（含缩进、展开箭头、图标、名称），
 * 并对已展开目录递归渲染子节点。选中态由 projectStore.selectedFile 驱动。
 * 注意：节点的实际点击行为（打开文件 / 触发 Tauri 目录选择）由父组件 FileTree 负责，
 * 本组件只转发点击，避免在递归组件里耦合具体业务，便于单独复用与测试。
 *
 * 关键 props:
 *  - file: ProjectFile  当前节点文件信息（含 children / expanded）
 *  - depth: number       嵌套层级，用于控制左侧缩进
 */
import { useProjectStore, type ProjectFile } from "../stores/project";

defineProps<{ file: ProjectFile; depth: number }>();
const projectStore = useProjectStore();

function handleClick() {
  // handled by the FileTreeNode wrapper
}
</script>

<style scoped>
.file-tree-node {
  user-select: none;
}

.ftn-row {
  display: flex;
  align-items: center;
  padding: 4px 8px;
  border-radius: 4px;
  cursor: pointer;
  gap: 4px;
  font-size: 13px;
  color: var(--text-secondary);
  transition: background var(--transition);
}

.ftn-row:hover {
  background: var(--bg-input);
}

.ftn-row.selected {
  background: rgba(137, 180, 250, 0.1);
  color: var(--accent);
}

.ftn-arrow {
  font-size: 10px;
  width: 12px;
  transition: transform var(--transition);
  color: var(--text-muted);
}

.ftn-arrow.expanded {
  transform: rotate(90deg);
}

.ftn-arrow-placeholder {
  width: 12px;
}

.ftn-icon {
  font-size: 10px;
  font-weight: 700;
  width: 16px;
  text-align: center;
  color: var(--text-muted);
}

.ftn-name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
</style>
