<template>
  <!-- 缩进说明：子节点 DOM 嵌套在父节点内，父级缩进已把子级整体右移，
       因此每层只需由 .ftn-children 再叠加一个「固定」缩进量即可（线性）。
       旧实现每层设 paddingLeft = depth*16+8，嵌套累加后变成二次增长
       （8+24+40+56…），第 6~7 层已右移约 500px，深层名字被挤出可视区。 -->
  <div class="file-tree-node">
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
    <!-- 子级容器：承担每层固定缩进 + 一条层级导引线（省横向空间，同时保持层级可读） -->
    <div
      v-if="file.type === 'directory' && file.expanded && file.children"
      class="ftn-children"
    >
      <FileTreeNode
        v-for="child in file.children"
        :key="child.path"
        :file="child"
        :depth="depth + 1"
      />
    </div>
  </div>
</template>

<script setup lang="ts">
import { useProjectStore } from "../stores/project";
import type { ProjectFile } from "../types/project";

/**
 * 文件树节点 — 递归渲染单个文件/目录条目。
 *
 * 缩进由每层 `.ftn-children` 容器叠加一个「固定」量实现（DOM 嵌套天然累加，
 * 故缩进随深度线性增长）；不再按 depth 逐层乘算，避免二次增长把深层节点挤出视野。
 *
 * props：
 * - file: ProjectFile 节点数据（来自 projectStore.files）。
 * - depth: number 嵌套层级（仅用于递归计数，缩进不再依赖它）。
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

/* 子级容器：承担每层「固定」缩进 ≈ 13px（margin 7 + border 1 + padding 5），
   并画一条层级导引线。因每层只叠加一次、且 DOM 嵌套天然累加，最终缩进随深度线性增长，
   深层节点不再被挤到屏幕外。 */
.ftn-children {
  margin-left: 7px;
  padding-left: 5px;
  border-left: 1px solid var(--border);
}

.ftn-row {
  display: flex;
  align-items: center;
  padding: 3px 6px;
  border-radius: 4px;
  cursor: pointer;
  gap: 3px;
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
  width: 10px;
  flex-shrink: 0;
  transition: transform var(--transition);
  color: var(--text-muted);
}

.ftn-arrow.expanded {
  transform: rotate(90deg);
}

.ftn-arrow-placeholder {
  width: 10px;
  flex-shrink: 0;
}

.ftn-icon {
  font-size: 10px;
  font-weight: 700;
  width: 14px;
  flex-shrink: 0;
  text-align: center;
  color: var(--text-muted);
}

.ftn-name {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
</style>
