<template>
  <div v-if="taskStore.plan" class="task-panel">
    <div class="task-header">任务执行</div>

    <div class="progress-bar">
      <div class="progress-fill" :style="{ width: `${Math.round(taskStore.progress * 100)}%` }"></div>
    </div>

    <div class="task-summary">
      <span>总计 {{ taskStore.steps.length }} 步</span>
      <span>完成 {{ completedCount }} 步</span>
      <span v-if="taskStore.runningStep">当前 {{ taskStore.runningStep.title }}</span>
    </div>

    <div v-if="taskStore.paused" class="pause-banner">
      <span class="pause-icon">PAUSED</span>
      <span v-if="taskStore.pauseMessage" class="pause-msg">{{ taskStore.pauseMessage }}</span>
    </div>

    <div v-if="taskStore.planConfirming" class="confirm-banner">
      <span class="confirm-label">确认执行此计划？(共 {{ taskStore.planConfirmStepsCount }} 步)</span>
      <div class="confirm-actions">
        <button class="btn-confirm" @click="handleConfirmPlan">确认执行</button>
        <button class="btn-reject" @click="handleRejectPlan">取消</button>
      </div>
    </div>

    <div class="task-list">
      <div
        v-for="(step, idx) in taskStore.steps"
        :key="step.id"
        class="task-item"
        :class="`status-${step.status}`"
      >
        <div class="task-row">
          <span class="step-index">{{ idx + 1 }}</span>
          <span class="task-icon" :class="`icon-${step.status}`">{{ statusIcon(step.status) }}</span>
          <div class="task-body">
            <span class="task-title">{{ step.title }}</span>
            <span class="task-status-label">{{ statusLabel(step.status) }}</span>
          </div>
          <span v-if="typeof step.retryCount === 'number' && step.retryCount > 0" class="retry-badge">重试 {{ step.retryCount }}</span>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from "vue";
import { useTaskStore } from "../stores/task";
import { useAgent } from "../composables/useAgent";

/**
 * TaskPanel —— 计划监控面板（侧边栏底部）。
 * 职责：展示当前任务的执行进度（进度条 + 步骤统计）、暂停横幅与计划确认横幅，
 * 并逐条列出步骤及其状态图标（pending/running/completed/failed/skipped）。
 * 当 Agent 请求确认计划时，提供「确认执行 / 取消」按钮。
 */
const taskStore = useTaskStore();
const { planConfirmResponse } = useAgent();
const completedCount = computed(() => taskStore.steps.filter((step) => step.status === "completed").length);

/** 把步骤状态映射为展示用的图标字符。 */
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

  /** 用户确认执行计划。 */
  function handleConfirmPlan() {
    planConfirmResponse(true);
  }

  /** 用户取消计划。 */
  function handleRejectPlan() {
    planConfirmResponse(false);
  }

/** 把步骤状态映射为中文文案。 */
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

.confirm-banner {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 10px 14px;
  background: #dbeafe;
  border-bottom: 1px solid #3b82f6;
  flex-shrink: 0;
  gap: 10px;
}

.confirm-label {
  font-size: 12px;
  font-weight: 600;
  color: #1e40af;
}

.confirm-actions {
  display: flex;
  gap: 6px;
}

.btn-confirm {
  padding: 4px 12px;
  font-size: 12px;
  border: none;
  border-radius: 4px;
  background: #3b82f6;
  color: #fff;
  cursor: pointer;
}

.btn-confirm:hover {
  background: #2563eb;
}

.btn-reject {
  padding: 4px 12px;
  font-size: 12px;
  border: 1px solid #d1d5db;
  border-radius: 4px;
  background: #fff;
  color: #374151;
  cursor: pointer;
}

.btn-reject:hover {
  background: #f3f4f6;
}

.task-summary {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
  padding: 10px 14px;
  font-size: 11px;
  color: var(--text-secondary);
  border-bottom: 1px solid rgba(255,255,255,0.04);
}

.task-list {
  flex: 1;
  overflow-y: auto;
}

.task-item {
  padding: 6px 14px;
  border-bottom: 1px solid rgba(255,255,255,0.04);
}

.task-row {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  cursor: pointer;
  padding: 4px 0;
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
}

.task-title {
  font-size: 12px;
  color: var(--text-primary);
  line-height: 1.4;
  word-break: break-word;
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

.task-detail-line {
  font-size: 11px;
  color: var(--text-muted);
  margin-top: 2px;
}


.expand-arrow {
  font-size: 10px;
  color: var(--text-muted);
  flex-shrink: 0;
  margin-top: 2px;
}

.task-detail {
  padding: 6px 0 6px 26px;
  border-top: 1px solid rgba(255,255,255,0.03);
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
  flex-shrink: 0;
  min-width: 50px;
}

.detail-value {
  color: var(--text-secondary);
  word-break: break-word;
}

.safety-tag {
  padding: 1px 6px;
  border-radius: 3px;
  font-size: 10px;
  font-weight: 500;
}

.safety-safe { background: rgba(34,197,94,0.15); color: #16a34a; }
.safety-risky { background: rgba(251,191,36,0.15); color: #b45309; }
.safety-dangerous { background: rgba(239,68,68,0.15); color: #dc2626; }

.complexity-tag {
  padding: 1px 6px;
  border-radius: 3px;
  font-size: 10px;
  font-weight: 500;
  background: rgba(99,102,241,0.1);
  color: #6366f1;
}

.status-running {
  background: rgba(99,102,241,0.04);
}

.status-failed {
  background: rgba(239,68,68,0.04);
}

@keyframes spin {
  from { transform: rotate(0deg); }
  to { transform: rotate(360deg); }
}
</style>
