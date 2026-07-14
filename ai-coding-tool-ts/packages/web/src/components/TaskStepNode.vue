<template>
  <div class="task-node">
    <div
      class="task-row"
      :class="`status-${step.status}`"
      :style="{ paddingLeft: `${12 + depth * 16}px` }"
      @click="toggle"
    >
      <span v-if="hasChildren" class="expand-arrow">{{ expanded ? '▾' : '▸' }}</span>
      <span v-else class="expand-arrow-spacer"></span>
      <span class="step-index">{{ step.path || (depth + 1) }}</span>
      <span class="task-icon" :class="`icon-${step.status}`">{{ statusIcon(step.status) }}</span>
      <div class="task-body">
        <span class="task-title">{{ step.title }}</span>
        <span class="task-status-label">{{ statusLabel(step.status) }}</span>
      </div>
      <span v-if="typeof step.retryCount === 'number' && step.retryCount > 0" class="retry-badge">重试 {{ step.retryCount }}</span>
    </div>

    <!-- 递归渲染子步骤（P2-2 嵌套拆分）。子组件按 parentStepId 自行查询，保持与扁平 steps 同一引用，状态更新天然同步 -->
    <div v-if="hasChildren && expanded" class="task-children">
      <TaskStepNode
        v-for="child in children"
        :key="child.id"
        :step="child"
        :depth="depth + 1"
      />
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from "vue";
import { useTaskStore } from "../stores/task";
import type { TaskStepItem } from "../stores/task";

/**
 * TaskStepNode —— 计划步骤的递归渲染节点（P2-2）。
 * 根据 step.parentStepId 从 taskStore.steps 中查询自己的子步骤并递归渲染，
 * 形成可折叠的嵌套树。组件自引用实现递归，无需预组装树结构。
 */
const props = defineProps<{ step: TaskStepItem; depth?: number }>();

const taskStore = useTaskStore();
const expanded = ref(true);

const depth = computed(() => props.depth ?? 0);
const children = computed(() =>
  taskStore.steps.filter((s) => s.parentStepId === props.step.id),
);
const hasChildren = computed(() => children.value.length > 0);

function toggle() {
  if (hasChildren.value) expanded.value = !expanded.value;
}

function statusIcon(status: string): string {
  switch (status) {
    case "pending": return "○";
    case "running": return "⟳";
    case "completed": return "✓";
    case "failed": return "✗";
    case "skipped": return "→";
    default: return "?";
  }
}

function statusLabel(status: string): string {
  switch (status) {
    case "pending": return "待执行";
    case "running": return "执行中";
    case "completed": return "已完成";
    case "failed": return "失败";
    case "skipped": return "跳过";
    default: return status;
  }
}
</script>

<style scoped>
.task-node {
  border-bottom: 1px solid rgba(255, 255, 255, 0.04);
}

.task-row {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  cursor: pointer;
  padding: 6px 14px 6px 12px;
}

.expand-arrow,
.expand-arrow-spacer {
  width: 12px;
  flex-shrink: 0;
  font-size: 10px;
  color: var(--text-muted);
  margin-top: 2px;
  text-align: center;
}

.task-row:hover {
  background: rgba(255, 255, 255, 0.03);
}

.step-index {
  width: 18px;
  height: 18px;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 10px;
  font-weight: 600;
  color: var(--text-muted);
  background: var(--bg-primary);
  border-radius: 4px;
  flex-shrink: 0;
  margin-top: 1px;
}

.task-icon {
  font-size: 13px;
  flex-shrink: 0;
  width: 16px;
  text-align: center;
  margin-top: 1px;
}

.task-body {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.task-title {
  font-size: 12px;
  color: var(--text-primary);
  line-height: 1.4;
  word-break: break-word;
}

.task-status-label {
  font-size: 11px;
  color: var(--text-muted);
}

.retry-badge {
  font-size: 10px;
  color: var(--warning);
  background: rgba(249, 226, 175, 0.12);
  border: 1px solid rgba(249, 226, 175, 0.25);
  border-radius: 999px;
  padding: 2px 6px;
}

.icon-pending { color: var(--text-muted); }
.icon-running { color: var(--accent); animation: spin 1.2s linear infinite; }
.icon-completed { color: var(--success); }
.icon-failed { color: var(--danger); }
.icon-skipped { color: var(--text-muted); }

.status-running {
  background: rgba(99, 102, 241, 0.04);
}

.status-failed {
  background: rgba(239, 68, 68, 0.04);
}

@keyframes spin {
  from { transform: rotate(0deg); }
  to { transform: rotate(360deg); }
}
</style>
