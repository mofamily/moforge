<template>
  <div class="task-list">
    <div v-if="taskStore.steps.length > 0" class="task-panel">
      <div class="task-info">
        <div class="ti-header">
          <span class="ti-name">{{ taskName }}</span>
          <span class="ti-status" :class="`status-${taskStatus}`">{{ statusLabel }}</span>
        </div>
        <div class="ti-meta">
          <span class="ti-path" :title="projectStore.rootPath">{{ projectStore.rootPath || '' }}</span>
        </div>
        <div class="ti-progress-bar">
          <div class="ti-progress-fill" :style="{ width: progressPct + '%' }"></div>
        </div>
        <div class="ti-progress-text">{{ completedCount }}/{{ taskStore.steps.length }} 步骤</div>
      </div>
      <div class="task-steps">
        <div
          v-for="step in taskStore.steps"
          :key="step.id"
          class="task-step-item"
        >
          <span class="ts-icon" :class="`icon-${step.status}`">{{ stepIcon(step.status) }}</span>
          <div class="ts-body">
            <span class="ts-title">{{ step.title || step.description || '步骤' }}</span>
            <span v-if="step.detail" class="ts-detail">{{ step.detail }}</span>
          </div>
        </div>
      </div>
    </div>
    <div v-else class="empty-tasks">
      <span class="empty-text">暂无任务</span>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from "vue";
import { useTaskStore } from "../stores/task";
import { useProjectStore } from "../stores/project";
import { useChatStore } from "../stores/chat";

const taskStore = useTaskStore();
const projectStore = useProjectStore();
const chatStore = useChatStore();

const taskName = computed(() => {
  const firstUser = chatStore.messages.find((m) => m.role === "user");
  if (!firstUser || !firstUser.content) return "任务";
  const text = firstUser.content.trim().replace(/\n/g, " ");
  return text.length > 24 ? text.slice(0, 24) + "..." : text;
});

const taskStatus = computed(() => {
  if (taskStore.planConfirming) return "confirming";
  if (!taskStore.plan) return "idle";
  const st = taskStore.plan.status;
  if (st === "running") return "running";
  if (st === "completed") return "completed";
  return "idle";
});

const statusLabel = computed(() => {
  const labels: Record<string, string> = {
    confirming: "待确认",
    running: "执行中",
    completed: "已完成",
    idle: "等待",
  };
  return labels[taskStatus.value] || taskStatus.value;
});

const completedCount = computed(() => taskStore.steps.filter(
  (s) => s.status === "completed" || s.status === "failed" || s.status === "skipped"
).length);

const progressPct = computed(() => {
  if (taskStore.steps.length === 0) return 0;
  return Math.round((completedCount.value / taskStore.steps.length) * 100);
});

function stepIcon(status: string): string {
  const icons: Record<string, string> = {
    pending: "○",
    running: "◉",
    completed: "✓",
    failed: "✗",
    skipped: "−",
  };
  return icons[status] || "○";
}
</script>

<style scoped>
.task-list {
  flex: 1;
  overflow-y: auto;
  padding-bottom: 8px;
}

.task-panel {
  padding: 8px 12px;
}

.task-info {
  margin-bottom: 12px;
}

.ti-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  margin-bottom: 4px;
}

.ti-name {
  font-size: 13px;
  font-weight: 600;
  color: var(--text-primary);
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ti-status {
  font-size: 10px;
  font-weight: 600;
  padding: 2px 8px;
  border-radius: 8px;
  white-space: nowrap;
}

.ti-status.status-running { color: #f59e0b; background: rgba(245, 158, 11, 0.1); }
.ti-status.status-completed { color: var(--success); background: rgba(74, 222, 128, 0.1); }
.ti-status.status-confirming { color: var(--accent); background: rgba(99, 102, 241, 0.1); }
.ti-status.status-idle { color: var(--text-muted); background: var(--bg-input); }

.ti-meta {
  margin-bottom: 8px;
}

.ti-path {
  font-size: 10px;
  color: var(--text-muted);
  font-family: var(--font-mono);
}

.ti-progress-bar {
  height: 3px;
  background: var(--bg-input);
  border-radius: 2px;
  overflow: hidden;
  margin-bottom: 4px;
}

.ti-progress-fill {
  height: 100%;
  background: var(--accent);
  border-radius: 2px;
  transition: width 0.3s ease;
}

.ti-progress-text {
  font-size: 10px;
  color: var(--text-muted);
  text-align: right;
}

.task-steps {
  margin-top: 8px;
}

.task-step-item {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 6px 8px;
  border-radius: 4px;
  transition: background var(--transition);
}

.task-step-item:hover {
  background: var(--bg-hover);
}

.ts-icon {
  flex-shrink: 0;
  font-size: 12px;
  width: 16px;
  text-align: center;
  margin-top: 1px;
}

.ts-icon.icon-pending { color: var(--text-muted); }
.ts-icon.icon-running { color: var(--accent); }
.ts-icon.icon-completed { color: var(--success); }
.ts-icon.icon-failed { color: var(--danger); }
.ts-icon.icon-skipped { color: var(--text-muted); }

.ts-body {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.ts-title {
  font-size: 12px;
  color: var(--text-primary);
  line-height: 1.3;
}

.ts-detail {
  font-size: 10px;
  color: var(--text-muted);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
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
