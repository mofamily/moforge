<template>
  <aside class="sidebar-v2" :style="{ width: collapsed ? '0px' : width + 'px', minWidth: collapsed ? '0' : '200px' }">
    <div v-show="!collapsed" class="sidebar-inner" ref="sidebarInnerRef">
      <div class="sidebar-section sidebar-brand">
        <div class="brand">
          <svg width="20" height="20" viewBox="0 0 64 64" fill="none">
            <circle cx="32" cy="32" r="28" fill="var(--bg-input)" />
            <rect x="16" y="20" width="32" height="28" rx="5" fill="var(--accent)" />
            <circle cx="44" cy="28" r="5" fill="#181825" />
            <circle cx="44" cy="39" r="5" fill="#181825" />
          </svg>
          <span class="brand-name">WorkBuddy</span>
        </div>
        <button class="new-task-btn" @click="$emit('newTask')">
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>
          新任务
        </button>
      </div>

      <div class="sidebar-split-area">
        <div class="sidebar-top-section" :style="{ flex: '1 1 0' }">
          <TaskList
            :task-groups="taskGroups"
            :selected-task-id="selectedTaskId"
            @new-task="$emit('newTask')"
            @select-task="$emit('selectTask', $event)"
            @context-menu="$emit('contextMenu', $event[0], $event[1])"
          />
        </div>

        <div
          class="sidebar-split-handle"
          :class="{ dragging: isDragging }"
          @mousedown="startVerticalResize"
        />

        <div class="sidebar-bottom-section" :style="{ flex: `0 0 ${bottomHeight}px` }">
          <div class="section-label">文件树</div>
          <FileTree />
        </div>
      </div>
    </div>
  </aside>
</template>

<script setup lang="ts">
import { ref } from "vue";
import TaskList from "./TaskList.vue";
import FileTree from "./FileTree.vue";
import type { TaskEntry } from "./TaskItem.vue";

/**
 * SidebarV2 —— V2 版左侧侧边栏。
 * 职责：顶部品牌区 + 新建任务按钮；中部可上下拖拽分栏，上为任务列表（TaskList），
 * 下为工作区文件树（FileTree，点击文件即在中间区 CodeEditor 查看）。支持折叠与自定义宽度。
 *
 * 关键 props：width（宽度）、collapsed（是否折叠）、taskGroups（分组任务列表）、selectedTaskId（选中任务）。
 * 关键 emits：newTask（新建）、selectTask（选中任务）、contextMenu（右键任务项，透传 id 与事件）。
 */
interface TaskGroup { key: string; label: string; items: TaskEntry[]; }

defineProps<{
  width: number;
  collapsed: boolean;
  taskGroups: TaskGroup[];
  selectedTaskId?: string;
}>();

defineEmits<{
  newTask: [];
  selectTask: [id: string];
  contextMenu: [id: string, event: MouseEvent];
}>();

const sidebarInnerRef = ref<HTMLElement | null>(null);
const bottomHeight = ref(200);
const isDragging = ref(false);

/** 拖拽分栏手柄：实时调整下方面板高度，并在 [minH, maxH] 区间内钳制。 */
function startVerticalResize(e: MouseEvent) {
  e.preventDefault();
  isDragging.value = true;

  const startY = e.clientY;
  const startH = bottomHeight.value;

  function onMove(me: MouseEvent) {
    const delta = startY - me.clientY;
    const minH = 120;
    const maxH = (sidebarInnerRef.value?.clientHeight || 600) - 180;
    bottomHeight.value = Math.max(minH, Math.min(maxH, startH + delta));
  }

  function onUp() {
    isDragging.value = false;
    document.removeEventListener("mousemove", onMove);
    document.removeEventListener("mouseup", onUp);
  }

  document.addEventListener("mousemove", onMove);
  document.addEventListener("mouseup", onUp);
}
</script>

<style scoped>
.sidebar-v2 {
  display: flex;
  flex-direction: column;
  border-right: 1px solid var(--border);
  background: var(--bg-secondary);
  overflow: hidden;
  transition: width 0.05s;
  flex-shrink: 0;
  user-select: none;
}

.sidebar-inner {
  display: flex;
  flex-direction: column;
  height: 100%;
  overflow: hidden;
  width: 100%;
}

.sidebar-brand {
  padding: 10px 12px;
  border-bottom: 1px solid var(--border);
  display: flex;
  flex-direction: column;
  gap: 8px;
  flex-shrink: 0;
}

.brand {
  display: flex;
  align-items: center;
  gap: 8px;
}

.brand-name {
  font-size: 15px;
  font-weight: 700;
  color: var(--text-primary);
  letter-spacing: -0.3px;
}

.new-task-btn {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  padding: 5px 0;
  border: 1px solid rgba(166, 227, 161, 0.3);
  border-radius: var(--radius);
  background: rgba(166, 227, 161, 0.06);
  color: var(--accent);
  font-size: 12px;
  cursor: pointer;
  transition: background 0.15s, border-color 0.15s;
}

.new-task-btn:hover {
  background: rgba(166, 227, 161, 0.12);
  border-color: rgba(166, 227, 161, 0.5);
}

.sidebar-split-area {
  flex: 1;
  overflow: hidden;
  display: flex;
  flex-direction: column;
}

.sidebar-top-section {
  overflow: auto;
  min-height: 0;
}

.sidebar-split-handle {
  height: 4px;
  cursor: row-resize;
  flex-shrink: 0;
  background: var(--border);
  transition: background 0.15s;
  margin: 2px 0;
}

.sidebar-split-handle:hover,
.sidebar-split-handle.dragging {
  background: var(--accent);
}

.sidebar-bottom-section {
  min-height: 100px;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

.section-label {
  padding: 6px 12px 4px;
  font-size: 11px;
  font-weight: 600;
  color: var(--text-muted);
  text-transform: uppercase;
  letter-spacing: 0.5px;
  user-select: none;
  flex-shrink: 0;
}
</style>
