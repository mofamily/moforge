<template>
  <div v-if="taskStore.steps.length > 0" class="task-panel">
    <div class="task-header">任务监控</div>

    <div v-if="taskStore.pendingSteps.length > 0" class="task-group">
      <div class="task-group-title" @click="pendingOpen = !pendingOpen">
        <span class="arrow">{{ pendingOpen ? "▼" : "▶" }}</span>
        <span>进行中 ({{ taskStore.pendingSteps.length }})</span>
      </div>
      <div v-if="pendingOpen" class="task-list">
        <div
          v-for="step in taskStore.pendingSteps"
          :key="step.id"
          class="task-item"
          :class="`status-${step.status}`"
        >
          <span class="task-icon" :class="`icon-${step.status}`">{{ statusIcon(step.status) }}</span>
          <span class="task-title" :class="{ strikethrough: step.status === 'completed' }">{{ step.title }}</span>
        </div>
      </div>
    </div>

    <div v-if="taskStore.completedSteps.length > 0" class="task-group">
      <div class="task-group-title" @click="completedOpen = !completedOpen">
        <span class="arrow">{{ completedOpen ? "▼" : "▶" }}</span>
        <span>已完成 ({{ taskStore.completedSteps.length }})</span>
      </div>
      <div v-if="completedOpen" class="task-list">
        <div
          v-for="step in taskStore.completedSteps"
          :key="step.id"
          class="task-item"
          :class="`status-${step.status}`"
        >
          <span class="task-icon" :class="`icon-${step.status}`">{{ statusIcon(step.status) }}</span>
          <span class="task-title" :class="{ strikethrough: step.status === 'completed' }">{{ step.title }}</span>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref } from "vue";
import { useTaskStore } from "../stores/task";

const taskStore = useTaskStore();
const pendingOpen = ref(true);
const completedOpen = ref(true);

function statusIcon(status: string): string {
  switch (status) {
    case "pending": return "○";
    case "running": return "⟳";
    case "completed": return "✓";
    case "failed": return "✗";
    default: return "?";
  }
}
</script>

<style scoped>
.task-panel {
  height: 100%;
  display: flex;
  flex-direction: column;
  background: var(--bg-secondary);
  border-left: 1px solid var(--border);
  overflow: hidden;
}

.task-header {
  padding: 12px 14px;
  font-size: 14px;
  font-weight: 600;
  color: var(--text-primary);
  border-bottom: 1px solid var(--border);
  flex-shrink: 0;
}

.task-group {
  border-bottom: 1px solid var(--border);
}

.task-group-title {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 14px;
  font-size: 12px;
  font-weight: 500;
  color: var(--text-muted);
  cursor: pointer;
  user-select: none;
}

.task-group-title:hover {
  background: var(--bg-primary);
}

.arrow {
  font-size: 10px;
  width: 14px;
  text-align: center;
}

.task-list {
  display: flex;
  flex-direction: column;
}

.task-item {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 6px 14px 6px 22px;
  font-size: 12px;
  line-height: 1.5;
  border-top: 1px solid rgba(255,255,255,0.03);
}

.task-icon {
  font-size: 12px;
  flex-shrink: 0;
  width: 16px;
  text-align: center;
}

.icon-pending { color: var(--text-muted); }
.icon-running { color: var(--accent); animation: spin 1.2s linear infinite; }
.icon-completed { color: var(--success); }
.icon-failed { color: var(--danger); }

.task-title {
  color: var(--text-secondary);
  word-break: break-word;
}

.task-title.strikethrough {
  text-decoration: line-through;
  color: var(--text-muted);
}

.status-running {
  background: rgba(var(--accent-rgb, 99, 102, 241), 0.06);
}

@keyframes spin {
  from { transform: rotate(0deg); }
  to { transform: rotate(360deg); }
}
</style>
