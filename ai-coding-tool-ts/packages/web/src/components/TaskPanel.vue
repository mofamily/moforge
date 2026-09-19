<template>
  <div v-if="taskStore.plan" class="task-panel">
    <div class="task-header">任务执行</div>

    <div class="task-content">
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

      <!-- 顶层拆分任务列表（仅粗粒度）：详细步骤（思考/工具调用）在对话区任务卡内展示，
           右栏只呈现拆分后的大体步骤清单，避免与对话区重复（用户反馈）。 -->
      <div class="task-list">
        <div
          v-for="(root, i) in rootSteps"
          :key="root.id"
          class="tl-row"
          :class="`st-${root.status}`"
        >
          <span class="tl-index">{{ i + 1 }}</span>
          <span class="tl-title">{{ root.title }}</span>
          <span class="tl-status" :class="`sp-${root.status}`">{{ statusLabel(root.status) }}</span>
        </div>
      </div>

      <!-- 任务总结卡片（G4，§4.1.3/§4.4）：结构化总结，按 severity 着色 -->
      <div v-if="summary" class="summary-card">
        <div class="summary-head">任务总结</div>
        <div class="summary-overview">{{ summary.overview }}</div>
        <div class="summary-stats">
          <span>总计 {{ summary.stats.total }}</span>
          <span class="stat-ok">完成 {{ summary.stats.done }}</span>
          <span class="stat-bad">失败 {{ summary.stats.failed }}</span>
          <span class="stat-skip">跳过 {{ summary.stats.skipped }}</span>
        </div>
        <div class="summary-sections">
          <div
            v-for="(sec, i) in summary.sections"
            :key="i"
            class="summary-section"
            :class="`sev-${sec.severity}`"
          >
            <div class="sec-title">{{ severityLabel(sec.severity) }} · {{ sec.title }}</div>
            <div class="sec-detail">{{ sec.detail }}</div>
          </div>
        </div>
      </div>
    </div>
  </div>

  <!-- P2-1 简单任务态：无 Plan 但在当前会话完成过一次助手回复时，展示「已完成」卡片，避免面板空白 -->
  <div v-else-if="taskStore.simpleTaskDone" class="task-panel">
    <div class="task-header">任务执行</div>
    <div class="simple-task-card">
      <span class="simple-icon">✓</span>
      <span class="simple-text">当前任务无需拆解</span>
    </div>
  </div>

  <!-- 问题5：空态 — 既无 plan 也未完成简单任务时，给出引导文案 -->
  <div v-else class="task-panel task-panel-empty">
    <div class="task-header">任务执行</div>
    <div class="empty-hint">
      <el-icon :size="20"><List /></el-icon>
      <p>暂无任务</p>
      <span>Agent 会把复杂需求拆成多步在此展示，简单对话不会展开。</span>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from "vue";
import { useTaskStore } from "../stores/task";
import { useAgent } from "../composables/useAgent";
import { List } from "@element-plus/icons-vue";

/**
 * TaskPanel —— 计划监控面板（侧边栏底部）。
 * 职责：仅展示当前任务的「顶层拆分任务列表」（粗粒度），含进度条与步骤统计；
 * 暂停/计划确认横幅与 G4 结构化总结卡片保留。详细的每个步骤（思考/工具调用/响应）
 * 由对话区 TaskCard 承载，右栏不再重复展开（用户反馈：右栏只展示大体列表）。
 */
const taskStore = useTaskStore();
const { planConfirmResponse } = useAgent();
const completedCount = computed(() => taskStore.steps.filter((step) => step.status === "completed").length);
/** 顶层步骤（无 parentStepId），即拆分后的大体任务清单。 */
const rootSteps = computed(() => taskStore.steps.filter((s) => !s.parentStepId));

// 结构化总结（G4）
const summary = computed(() => taskStore.summary);

/** 用户确认执行计划。 */
function handleConfirmPlan() {
  planConfirmResponse(true);
}

/** 用户取消计划。 */
function handleRejectPlan() {
  planConfirmResponse(false);
}

/** 步骤状态中文标签（顶层列表用）。 */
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

/** 严重度中文标签（用于总结卡片着色标题）。 */
function severityLabel(sev: string): string {
  switch (sev) {
    case "critical": return "严重";
    case "major": return "中等";
    case "minor": return "轻微";
    case "ok": return "正常";
    default: return sev;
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

.task-content {
  flex: 1;
  overflow-y: auto;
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

/* 顶层拆分任务列表（粗粒度） */
.task-list {
  display: flex;
  flex-direction: column;
  padding: 6px 10px;
  gap: 4px;
}
.tl-row {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 10px;
  border: 1px solid var(--border);
  border-radius: 6px;
  background: var(--bg-input);
  font-size: 12px;
}
.tl-row.st-running { border-color: rgba(59,130,246,0.5); }
.tl-row.st-completed { border-color: rgba(22,163,74,0.4); }
.tl-row.st-failed { border-color: rgba(220,38,38,0.4); }
.tl-index {
  flex-shrink: 0;
  width: 18px;
  height: 18px;
  border-radius: 50%;
  background: var(--accent);
  color: #fff;
  font-size: 10px;
  font-weight: 700;
  display: flex;
  align-items: center;
  justify-content: center;
}
.tl-row.st-completed .tl-index { background: var(--success, #16a34a); }
.tl-row.st-failed .tl-index { background: var(--danger, #dc2626); }
.tl-row.st-skipped .tl-index { background: var(--text-muted); }
.tl-title {
  flex: 1;
  min-width: 0;
  color: var(--text-primary);
  font-weight: 500;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.tl-status {
  flex-shrink: 0;
  font-size: 10px;
  font-weight: 700;
  padding: 1px 8px;
  border-radius: 999px;
}
.sp-pending { background: rgba(130,140,170,0.16); color: var(--text-muted); }
.sp-running { background: rgba(59,130,246,0.14); color: var(--accent); }
.sp-completed { background: rgba(22,163,74,0.14); color: var(--success); }
.sp-failed { background: rgba(220,38,38,0.14); color: var(--danger); }
.sp-skipped { background: rgba(130,140,170,0.16); color: var(--text-muted); }

/* 任务总结卡片（G4） */
.summary-card {
  margin: 10px 14px 14px;
  border: 1px solid rgba(255, 255, 255, 0.08);
  border-radius: 8px;
  background: rgba(255, 255, 255, 0.02);
  overflow: hidden;
}

.summary-head {
  padding: 8px 12px;
  font-size: 12px;
  font-weight: 600;
  color: var(--text-primary);
  border-bottom: 1px solid rgba(255, 255, 255, 0.06);
  background: rgba(255, 255, 255, 0.03);
}

.summary-overview {
  padding: 8px 12px;
  font-size: 11px;
  line-height: 1.5;
  color: var(--text-secondary);
  word-break: break-word;
}

.summary-stats {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
  padding: 0 12px 8px;
  font-size: 10px;
  color: var(--text-muted);
}

.stat-ok { color: var(--success); }
.stat-bad { color: var(--danger); }
.stat-skip { color: var(--text-muted); }

.summary-sections {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 4px 12px 12px;
}

.summary-section {
  border-left: 3px solid var(--text-muted);
  padding: 4px 8px;
  background: rgba(255, 255, 255, 0.02);
  border-radius: 0 4px 4px 0;
}

.sev-critical { border-left-color: #dc2626; }
.sev-major { border-left-color: #f59e0b; }
.sev-minor { border-left-color: #eab308; }
.sev-ok { border-left-color: #16a34a; }

.sec-title {
  font-size: 11px;
  font-weight: 600;
  color: var(--text-primary);
  margin-bottom: 2px;
}

.sec-detail {
  font-size: 10px;
  line-height: 1.5;
  color: var(--text-muted);
  white-space: pre-wrap;
  word-break: break-word;
}

.simple-task-card {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 10px 14px;
  margin: 10px 14px;
  background: rgba(34,197,94,0.08);
  border: 1px solid rgba(34,197,94,0.25);
  border-radius: 6px;
  flex-shrink: 0;
}

.simple-icon {
  width: 18px;
  height: 18px;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 12px;
  font-weight: 700;
  color: #16a34a;
  background: rgba(34,197,94,0.18);
  border-radius: 50%;
  flex-shrink: 0;
}

.simple-text {
  font-size: 12px;
  font-weight: 600;
  color: #16a34a;
}

/* 问题5：空态 — 居中浅色引导文案，避免右栏空白 */
.task-panel-empty .empty-hint {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8px;
  padding: 32px 16px;
  color: var(--text-muted);
  text-align: center;
  min-height: 160px;
}
.task-panel-empty .empty-hint p {
  font-size: 13px;
  font-weight: 600;
  color: var(--text-secondary);
  margin: 4px 0 0;
}
.task-panel-empty .empty-hint span {
  font-size: 12px;
  max-width: 220px;
  line-height: 1.5;
  opacity: 0.85;
}
</style>
