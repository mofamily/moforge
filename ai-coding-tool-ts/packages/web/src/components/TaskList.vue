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
import type { TaskEntry } from "./TaskItem.vue";

/**
 * TaskList —— 任务列表组件（侧边栏分组展示）。
 * 职责：按分组（活跃 / 草稿 / 已完成）渲染任务项，标注置顶(P)/已完成(C)/草稿(D)/活跃(A) 图标；
 * 点击选中任务，右键唤起上下文菜单。
 *
 * 关键 props：taskGroups（分组任务）、selectedTaskId（当前选中任务）。
 * 关键 emits：newTask（新建）、selectTask（选中，透传 id）、contextMenu（右键，透传 id 与事件）。
 */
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
  flex: 1;
  overflow-y: auto;
  padding-bottom: 8px;
}

.tl-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 10px 12px 8px;
}

.tl-title {
  font-size: 12px;
  font-weight: 600;
  color: var(--text-muted);
  text-transform: uppercase;
  letter-spacing: 0.5px;
}

.tl-new-btn {
  width: 22px;
  height: 22px;
  border: none;
  border-radius: 4px;
  background: rgba(166, 227, 161, 0.1);
  color: var(--accent);
  font-size: 16px;
  line-height: 1;
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  transition: background 0.15s;
}

.tl-new-btn:hover {
  background: rgba(166, 227, 161, 0.2);
}

.tl-groups {
  padding: 0 4px;
}

.tl-group {
  margin-bottom: 2px;
}

.tl-group-label {
  padding: 6px 8px 4px;
  font-size: 10px;
  font-weight: 600;
  color: var(--text-muted);
  text-transform: uppercase;
  letter-spacing: 0.5px;
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.tl-count {
  font-size: 9px;
  color: var(--text-muted);
  background: var(--bg-input);
  padding: 1px 6px;
  border-radius: 8px;
}

.tl-item {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 5px 8px;
  border-radius: 4px;
  cursor: pointer;
  transition: background 0.1s;
}

.tl-item:hover {
  background: var(--bg-hover, rgba(255, 255, 255, 0.04));
}

.tl-item.active {
  background: rgba(166, 227, 161, 0.08);
}

.tl-item-icon {
  width: 18px;
  height: 18px;
  border-radius: 3px;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 9px;
  font-weight: 700;
  flex-shrink: 0;
  background: var(--bg-input);
  color: var(--text-muted);
}

.tl-item-name {
  font-size: 12px;
  color: var(--text-primary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.tl-empty {
  padding: 24px 12px;
  text-align: center;
  font-size: 13px;
  color: var(--text-muted);
}
</style>
