<template>
  <aside class="sidebar-v2" :style="{ width: collapsed ? '0px' : width + 'px', minWidth: collapsed ? '0' : '200px' }">
    <div v-show="!collapsed" class="sidebar-inner">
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

      <div class="sidebar-scroll">
        <div class="section-label">工作目录</div>
        <div class="workspace-row">
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/></svg>
          <span>{{ workspacePath || '未选择' }}</span>
        </div>

        <div class="section-label section-collapse" @click="showFileTree = !showFileTree">
          <svg class="collapse-arrow" :class="{ open: showFileTree }" width="8" height="8" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round"><polyline points="6 9 12 15 18 9"/></svg>
          文件浏览
        </div>
        <div v-show="showFileTree" class="filetree-wrapper">
          <FileTree />
        </div>

        <div class="section-label">任务</div>
        <template v-if="taskGroups.length">
          <div v-for="group in taskGroups" :key="group.key" class="task-group-section">
            <div class="sub-label">{{ group.label }}</div>
            <TaskItem
              v-for="task in group.items"
              :key="task.id"
              :task="task"
              :selected="selectedTaskId === task.id"
              @select="(id: string) => $emit('selectTask', id)"
              @rename="(id: string) => $emit('renameTask', id)"
              @pin="(id: string) => $emit('pinTask', id)"
              @group="(id: string, gid?: string) => $emit('groupTask', id, gid)"
              @export="(id: string) => $emit('exportTask', id)"
              @archive="(id: string) => $emit('archiveTask', id)"
            />
          </div>
        </template>
        <div v-else class="empty-hint">点击"新任务"开始</div>

        <div class="section-label">会话</div>
        <slot name="sessions" />
      </div>
    </div>
  </aside>
</template>

<script setup lang="ts">
import { ref } from "vue";
import FileTree from "./FileTree.vue";
import TaskItem, { type TaskEntry } from "./TaskItem.vue";

interface TaskGroup { key: string; label: string; items: TaskEntry[]; }

defineProps<{
  width: number;
  collapsed: boolean;
  taskGroups: TaskGroup[];
  selectedTaskId?: string;
  workspacePath?: string;
}>();

defineEmits<{
  newTask: [];
  selectTask: [id: string];
  renameTask: [id: string];
  pinTask: [id: string];
  groupTask: [id: string, groupId?: string];
  exportTask: [id: string];
  archiveTask: [id: string];
}>();

const showFileTree = ref(true);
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

.sidebar-scroll {
  flex: 1;
  overflow-y: auto;
  padding-bottom: 12px;
}

.section-label {
  padding: 8px 12px 4px;
  font-size: 11px;
  font-weight: 600;
  color: var(--text-muted);
  text-transform: uppercase;
  letter-spacing: 0.5px;
  user-select: none;
}

.section-collapse {
  cursor: pointer;
  display: flex;
  align-items: center;
  gap: 4px;
}

.section-collapse:hover {
  color: var(--text-secondary);
}

.collapse-arrow {
  transition: transform 0.15s;
}

.collapse-arrow.open {
  transform: rotate(90deg);
}

.sub-label {
  padding: 4px 12px 2px;
  font-size: 11px;
  color: var(--text-muted);
}

.workspace-row {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 2px 12px 8px;
  font-size: 12px;
  color: var(--text-muted);
  overflow: hidden;
}

.workspace-row span {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.filetree-wrapper {
  padding: 0 4px;
}

.task-group-section {
  margin-bottom: 2px;
}

.empty-hint {
  padding: 12px 12px;
  font-size: 12px;
  color: var(--text-muted);
}
</style>
