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
import { useProjectStore } from "../stores/project";
import type { ProjectFile } from "../types/project";

/**
 * 文件树节点 — 递归渲染单个文件/目录条目，按 depth 缩进。
 *
 * props：
 * - file: ProjectFile 节点数据（来自 projectStore.files）。
 * - depth: number 嵌套层级（控制缩进）。
 * 本组件无 emits：点击目录切换展开，点击文件触发 projectStore.selectFile。
 */
const props = defineProps<{ file: ProjectFile; depth: number }>();
const projectStore = useProjectStore();

function handleClick() {
  if (props.file.type === "directory") {
    projectStore.toggleExpand(props.file.path);
  } else {
    projectStore.selectFile(props.file.path);
  }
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
