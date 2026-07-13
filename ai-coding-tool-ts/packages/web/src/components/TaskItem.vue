<template>
  <div
    class="task-item"
    :class="{ selected: selected, pinned: task.pinned }"
    @click="$emit('select', task.id)"
    @contextmenu.prevent="showMenu"
    draggable="true"
    @dragstart="$emit('dragstart', task.id, $event)"
    @dragover.prevent
    @drop="$emit('drop', task.id, $event)"
  >
    <span class="task-name">{{ task.name }}</span>
    <button v-if="!task.pinned" class="task-more" title="更多操作" @click.stop="showMenu">
      <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor"><circle cx="12" cy="5" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="12" cy="19" r="2"/></svg>
    </button>
    <svg v-else class="pin-icon" width="10" height="10" viewBox="0 0 24 24" fill="currentColor" opacity="0.4"><path d="M16 12V4h1V2H7v2h1v8l-2 2v2h5.2v6h1.6v-6H18v-2l-2-2z"/></svg>

    <ContextMenu ref="menuRef" :items="menuItems" @select="handleMenu" @close="menuOpen = false" />
  </div>
</template>

<script setup lang="ts">
import { ref } from "vue";
import ContextMenu, { type ContextMenuItem } from "./ContextMenu.vue";

/** 任务列表项的数据结构 */
export interface TaskEntry {
  /** 任务 id */
  id: string;
  /** 任务名 */
  name: string;
  /** 是否置顶 */
  pinned: boolean;
  /** 所属分组 id */
  groupId?: string;
  /** 任务状态 */
  status?: string;
}

/**
 * 任务列表项 — 展示单个任务，支持点击选中、右键菜单（重命名/置顶/分组/导出/
 * 归档）与拖拽排序。置顶项通过 CSS order 排到最前。
 *
 * props：task: TaskEntry、selected?: boolean。
 * emits：select / rename / pin / group / export / archive / dragstart / drop。
 */
const props = defineProps<{
  task: TaskEntry;
  selected?: boolean;
}>();

const emit = defineEmits<{
  select: [id: string];
  rename: [id: string];
  pin: [id: string];
  group: [id: string, groupId?: string];
  export: [id: string];
  archive: [id: string];
  dragstart: [id: string, e: DragEvent];
  drop: [id: string, e: DragEvent];
}>();

const menuRef = ref<InstanceType<typeof ContextMenu>>();
const menuOpen = ref(false);

const menuItems: ContextMenuItem[] = [
  { id: "rename", label: "重命名", icon: "✎" },
  { id: "pin", label: "置顶", icon: "📌" },
  {
    id: "group",
    label: "分组",
    icon: "📁",
    children: [
      { id: "group-new", label: "新建分组" },
    ],
  },
  { id: "export", label: "导出对话记录", icon: "↓" },
  { id: "archive", label: "归档", icon: "🗄", danger: true },
];

function showMenu(e: MouseEvent) {
  menuRef.value?.open(e.clientX, e.clientY);
  menuOpen.value = true;
}

// 将右键菜单选择映射为对应 emit
function handleMenu(id: string, parentId?: string) {
  switch (id) {
    case "rename": emit("rename", props.task.id); break;
    case "pin": emit("pin", props.task.id); break;
    case "group-new": emit("group", props.task.id); break;
    case "export": emit("export", props.task.id); break;
    case "archive": emit("archive", props.task.id); break;
  }
  menuOpen.value = false;
}
</script>

<style scoped>
.task-item {
  display: flex;
  align-items: center;
  padding: 5px 12px;
  border-radius: 6px;
  font-size: 13px;
  color: var(--text-secondary);
  cursor: pointer;
  transition: background 0.1s, color 0.1s;
  user-select: none;
}

.task-item:hover {
  background: rgba(205, 214, 244, 0.04);
  color: var(--text-primary);
}

.task-item.selected {
  background: rgba(205, 214, 244, 0.08);
  color: var(--text-primary);
}

.task-item.pinned {
  order: -1;
}

.task-name {
  flex: 1;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.task-more {
  width: 20px;
  height: 20px;
  border: none;
  background: transparent;
  color: var(--text-muted);
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: 4px;
  opacity: 0;
  transition: opacity 0.1s;
  flex-shrink: 0;
}

.task-item:hover .task-more {
  opacity: 1;
}

.task-more:hover {
  color: var(--text-primary);
  background: var(--bg-input);
}

.pin-icon {
  flex-shrink: 0;
  color: var(--text-muted);
}
</style>
