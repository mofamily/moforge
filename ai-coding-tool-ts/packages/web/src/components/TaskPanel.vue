<template>
  <div v-if="taskStore.plan" class="task-panel">
    <div class="task-header">任务执行</div>

    <div class="progress-bar">
      <div class="progress-fill" :style="{ width: `${Math.round(taskStore.progress * 100)}%` }"></div>
    </div>

    <div v-if="taskStore.paused" class="pause-banner">
      <span class="pause-icon">PAUSED</span>
      <span v-if="taskStore.pauseMessage" class="pause-msg">{{ taskStore.pauseMessage }}</span>
    </div>

    <div class="task-list">
      <div
        v-for="(step, idx) in taskStore.steps"
        :key="step.id"
        class="task-item"
        :class="`status-${step.status}`"
      >
        <span class="step-index">{{ idx + 1 }}</span>
        <span class="task-icon" :class="`icon-${step.status}`">{{ statusIcon(step.status) }}</span>
        <div class="task-body">
          <div class="task-title">{{ step.title }}</div>
          <div class="task-meta">
            <span class="task-status">{{ statusLabel(step.status) }}</span>
            <span class="task-retry">重试 {{ step.retryCount || 0 }} 次</span>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { useTaskStore } from "../stores/task";

const taskStore = useTaskStore();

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
.task-panel {
  height: 100%;
  display: flex;
  flex-direction: column;
  background: var(--bg-secondary);
  border-left: 1px solid var(--border);
  overflow: hidden;
}

.task-header {
  padding: 10px 14px;
  font-size: 13px;
  font-weight: 600;
  color: var(--text-primary);
  border-bottom: 1px solid var(--border);
  flex-shrink: 0;
}

.progress-bar {
  position: relative;
  height: 4px;
  background: var(--bg-primary);
  flex-shrink: 0;
}

.progress-fill {
  height: 100%;
  background: var(--accent);
  transition: width 0.3s ease;
}

.pause-banner {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 14px;
  background: #fef3c7;
  border-bottom: 1px solid #f59e0b;
  flex-shrink: 0;
}

.pause-icon {
  font-size: 11px;
  font-weight: 700;
  color: #92400e;
  background: #fbbf24;
  padding: 2px 6px;
  border-radius: 3px;
}

.pause-msg {
  font-size: 11px;
  color: #92400e;
  word-break: break-word;
}

.task-list {
  flex: 1;
  overflow-y: auto;
}

.task-item {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 10px 14px;
  border-bottom: 1px solid rgba(255,255,255,0.04);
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

.icon-pending { color: var(--text-muted); }
.icon-running { color: var(--accent); animation: spin 1.2s linear infinite; }
.icon-completed { color: var(--success); }
.icon-failed { color: var(--danger); }
.icon-skipped { color: var(--text-muted); }

.task-body {
  flex: 1;
  min-width: 0;
}

.task-title {
  font-size: 12px;
  color: var(--text-primary);
  line-height: 1.4;
  word-break: break-word;
}

.task-meta {
  display: flex;
  gap: 10px;
  margin-top: 4px;
  font-size: 11px;
  color: var(--text-muted);
}

@keyframes spin {
  from { transform: rotate(0deg); }
  to { transform: rotate(360deg); }
}
</style>
