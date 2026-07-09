<template>
  <div class="task-list">
    <div class="tl-header">
      <span class="tl-title">任务</span>
      <button class="tl-new-btn" @click="$emit('newTask')" title="新建任务">+</button>
    </div>
    <div class="tl-groups">
      <template v-if="taskGroups.length">
        <div v-for="group in taskGroups" :key="group.key" class="tl-group">
          <div class="tl-group-label">{{ group.label }} <span class="tl-count">{{ group.items.length }}</span></div>
          <div
            v-for="task in group.items"
            :key="task.id"
            class="tl-item"
            :class="{ active: selectedTaskId === task.id }"
            @click="$emit('selectTask', task.id)"
            @contextmenu.prevent="$emit('contextMenu', task.id, $event)"
          >
            <div class="tl-item-icon">
              <template v-if="task.pinned">P</template>
              <template v-else-if="group.key === 'completed'">C</template>
              <template v-else-if="group.key === 'draft'">D</template>
              <template v-else>A</template>
            </div>
            <div class="tl-item-name">{{ task.name }}</div>
          </div>
        </div>
      </template>
      <div v-else class="tl-empty">暂无任务，点击 + 创建</div>
    </div>
  </div>
</template>

<script setup lang="ts">
interface TaskEntry { id: string; name: string; pinned: boolean; groupId?: string; }

interface TaskGroup { key: string; label: string; items: TaskEntry[]; }

defineProps<{
  taskGroups: TaskGroup[];
  selectedTaskId?: string;
}>();

defineEmits<{
  newTask: [];
  selectTask: [id: string];
  contextMenu: [id: string, event: MouseEvent];
}>();
</script>

<style scoped>
.task-list {
  display: flex;
  flex-direction: column;
  height: 100%;
  overflow: hidden;
}

.tl-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 6px 12px;
  border-bottom: 1px solid var(--border);
  flex-shrink: 0;
}

.tl-title {
  font-size: 11px;
  font-weight: 600;
  color: var(--text-muted);
  text-transform: uppercase;
  letter-spacing: 0.5px;
}

.tl-new-btn {
  width: 20px;
  height: 20px;
  display: flex;
  align-items: center;
  justify-content: center;
  border: 1px solid var(--border);
  border-radius: 4px;
  background: none;
  color: var(--text-muted);
  font-size: 14px;
  cursor: pointer;
  transition: color 0.15s, border-color 0.15s;
}

.tl-new-btn:hover {
  color: var(--accent);
  border-color: var(--accent);
}

.tl-groups {
  flex: 1;
  overflow-y: auto;
}

.tl-group {
  margin-top: 2px;
}

.tl-group-label {
  padding: 6px 12px 2px;
  font-size: 10px;
  font-weight: 600;
  color: var(--text-muted);
  text-transform: uppercase;
  letter-spacing: 0.3px;
}

.tl-count {
  color: var(--text-muted);
  font-weight: 400;
}

.tl-item {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 5px 12px;
  cursor: pointer;
  transition: background 0.1s;
  border-radius: 0;
}

.tl-item:hover {
  background: var(--bg-hover);
}

.tl-item.active {
  background: rgba(166, 227, 161, 0.1);
  border-right: 2px solid var(--accent);
}

.tl-item-icon {
  width: 18px;
  height: 18px;
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: 4px;
  background: var(--bg-input);
  font-size: 10px;
  color: var(--text-muted);
  flex-shrink: 0;
}

.tl-item.active .tl-item-icon {
  background: var(--accent);
  color: #1e1e2e;
}

.tl-item-name {
  font-size: 12px;
  color: var(--text-primary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.tl-empty {
  padding: 16px 12px;
  font-size: 12px;
  color: var(--text-muted);
  text-align: center;
}
</style>
