<template>
  <div class="task-list">
    <div v-if="groups.length" class="task-groups">
      <div v-for="group in groups" :key="group.key" class="task-group">
        <div class="group-header" :class="{ collapsed: collapsedGroups.has(group.key) }" @click="toggleGroup(group.key)">
          <svg class="group-chevron" width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round"><polyline points="6 9 12 15 18 9"/></svg>
          <span class="group-title">{{ group.label }}</span>
          <span class="group-count">{{ group.items.length }}</span>
        </div>
        <div v-show="!collapsedGroups.has(group.key)" class="group-items">
          <TaskItem
            v-for="task in group.items"
            :key="task.id"
            :task="task"
            :selected="selectedId === task.id"
            @select="$emit('select', task.id)"
            @rename="(id: string) => $emit('rename', id)"
            @pin="(id: string) => $emit('pin', id)"
            @group="(id: string, gid?: string) => $emit('group', id, gid)"
            @export="(id: string) => $emit('export', id)"
            @archive="(id: string) => $emit('archive', id)"
            @dragstart="(id: string, e: DragEvent) => $emit('dragstart', id, e)"
            @drop="(id: string, e: DragEvent) => $emit('drop', id, e)"
          />
        </div>
      </div>
    </div>
    <div v-else class="empty-tasks">
      <span class="empty-text">暂无任务</span>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref } from "vue";
import TaskItem, { type TaskEntry } from "./TaskItem.vue";

interface TaskGroup {
  key: string;
  label: string;
  items: TaskEntry[];
}

defineProps<{
  groups: TaskGroup[];
  selectedId?: string;
}>();

defineEmits<{
  select: [id: string];
  rename: [id: string];
  pin: [id: string];
  group: [id: string, groupId?: string];
  export: [id: string];
  archive: [id: string];
  dragstart: [id: string, e: DragEvent];
  drop: [id: string, e: DragEvent];
}>();

const collapsedGroups = ref(new Set<string>());

function toggleGroup(key: string) {
  if (collapsedGroups.value.has(key)) {
    collapsedGroups.value.delete(key);
  } else {
    collapsedGroups.value.add(key);
  }
}
</script>

<style scoped>
.task-list {
  flex: 1;
  overflow-y: auto;
  padding-bottom: 8px;
}

.task-group {
  margin-bottom: 2px;
}

.group-header {
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 6px 12px;
  font-size: 11px;
  font-weight: 600;
  color: var(--text-muted);
  text-transform: uppercase;
  cursor: pointer;
  user-select: none;
}

.group-header:hover {
  color: var(--text-secondary);
}

.group-chevron {
  transition: transform 0.15s;
  flex-shrink: 0;
}

.group-header.collapsed .group-chevron {
  transform: rotate(-90deg);
}

.group-title {
  flex: 1;
}

.group-count {
  font-size: 10px;
  background: var(--bg-input);
  padding: 1px 6px;
  border-radius: 8px;
}

.empty-tasks {
  padding: 24px 12px;
  text-align: center;
}

.empty-text {
  font-size: 13px;
  color: var(--text-muted);
}
</style>
