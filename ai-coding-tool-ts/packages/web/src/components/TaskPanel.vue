<template>
  <div v-if="taskStore.plan" class="task-panel">
    <div class="task-header">任务执行</div>

    <div class="progress-bar">
      <div class="progress-fill" :style="{ width: `${Math.round(taskStore.progress * 100)}%` }"></div>
      <span class="progress-text">{{ Math.round(taskStore.progress * 100) }}%</span>
    </div>

    <div v-if="taskStore.paused" class="pause-banner">
      <span class="pause-icon">PAUSED</span>
      <span v-if="taskStore.pauseMessage" class="pause-msg">{{ taskStore.pauseMessage }}</span>
    </div>

    <div v-if="taskStore.planConfirming" class="confirm-banner">
      <span class="confirm-label">确认执行此计划？</span>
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
        :class="[`status-${step.status}`, { expanded: expandedId === step.id }]"
      >
        <div class="task-row" @click="toggle(step.id)">
          <span class="step-index">{{ idx + 1 }}</span>
          <span class="task-icon" :class="`icon-${step.status}`">{{ statusIcon(step.status) }}</span>
          <div class="task-body">
            <span class="task-title">{{ step.title }}</span>
            <span v-if="step.detail" class="task-detail-line">{{ step.detail }}</span>
          </div>
          <span class="expand-arrow">{{ expandedId === step.id ? '▼' : '▶' }}</span>
        </div>
        <div v-if="expandedId === step.id" class="task-detail">
          <div v-if="step.description" class="detail-row">
            <span class="detail-label">描述</span>
            <span class="detail-value">{{ step.description }}</span>
          </div>
          <div v-if="step.safety" class="detail-row">
            <span class="detail-label">安全等级</span>
            <span class="detail-value safety-tag" :class="`safety-${step.safety}`">{{ step.safety }}</span>
          </div>
          <div v-if="step.complexity" class="detail-row">
            <span class="detail-label">复杂度</span>
            <span class="detail-value complexity-tag" :class="`complexity-${step.complexity}`">{{ step.complexity }}</span>
          </div>
          <div v-if="step.dependencies && step.dependencies.length > 0" class="detail-row">
            <span class="detail-label">依赖步骤</span>
            <span class="detail-value">{{ step.dependencies.join(', ') }}</span>
          </div>
          <div v-if="step.result" class="detail-row">
            <span class="detail-label">结果</span>
            <span class="detail-value result-text">{{ step.result }}</span>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref } from "vue";
import { useTaskStore } from "../stores/task";
import { useAgent } from "../composables/useAgent";

const taskStore = useTaskStore();
const { planConfirmResponse } = useAgent();
const expandedId = ref<string | null>(null);

function toggle(id: string) {
  expandedId.value = expandedId.value === id ? null : id;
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

  function handleConfirmPlan() {
    planConfirmResponse(true);
  }

  function handleRejectPlan() {
    planConfirmResponse(false);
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
  border-radius: 0 2px 2px 0;
}

.progress-text {
  display: none;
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

.task-list {
  flex: 1;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
}

.task-item {
  border-bottom: 1px solid rgba(255,255,255,0.04);
}

.task-row {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 8px 14px;
  cursor: pointer;
  user-select: none;
}

.task-row:hover {
  background: var(--bg-primary);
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
  color: var(--text-secondary);
  word-break: break-word;
  line-height: 1.4;
}

.task-detail-line {
  display: block;
  font-size: 11px;
  color: var(--text-muted);
  margin-top: 2px;
  word-break: break-word;
}

.expand-arrow {
  font-size: 10px;
  color: var(--text-muted);
  flex-shrink: 0;
  margin-top: 3px;
}

.task-detail {
  padding: 8px 14px 12px 50px;
  display: flex;
  flex-direction: column;
  gap: 6px;
  background: var(--bg-primary);
  border-top: 1px solid rgba(255,255,255,0.03);
}

.detail-row {
  display: flex;
  gap: 8px;
  font-size: 11px;
}

.detail-label {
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

.result-text {
  font-family: monospace;
  font-size: 10px;
  max-height: 120px;
  overflow-y: auto;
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
