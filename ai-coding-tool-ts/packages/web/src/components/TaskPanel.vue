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

      <!-- 深度思考区（G1，§4.4）：规划理由，默认折叠，运行中可展开 -->
      <div v-if="planThinking.length" class="thinking-area">
        <div class="thinking-head" @click="thinkingOpen = !thinkingOpen">
          <span class="thinking-caret">{{ thinkingOpen ? '▾' : '▸' }}</span>
          <span class="thinking-title">深度思考</span>
          <span class="thinking-hint">{{ thinkingOpen ? '收起' : '展开' }}</span>
        </div>
        <pre v-if="thinkingOpen" class="thinking-text">{{ planThinkingText }}</pre>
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
        <!-- P2-2 递归渲染嵌套步骤树：只渲染根步骤，子步骤由 TaskStepNode 按 parentStepId 递归展开 -->
        <TaskStepNode
          v-for="root in rootSteps"
          :key="root.id"
          :step="root"
          :depth="0"
        />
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
      <span class="simple-text">简单任务 · 已完成</span>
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
import { computed, ref } from "vue";
import { useTaskStore } from "../stores/task";
import { useAgent } from "../composables/useAgent";
import { List } from "@element-plus/icons-vue";
import TaskStepNode from "./TaskStepNode.vue";

/**
 * TaskPanel —— 计划监控面板（侧边栏底部）。
 * 职责：展示当前任务的执行进度（进度条 + 步骤统计）、深度思考区（G1）、暂停/计划确认横幅、
 * 嵌套步骤树（P2-2），以及任务完成后的结构化总结卡片（G4）。
 */
const taskStore = useTaskStore();
const { planConfirmResponse } = useAgent();
const completedCount = computed(() => taskStore.steps.filter((step) => step.status === "completed").length);
/** 根步骤（无 parentStepId），作为嵌套树入口（P2-2）。 */
const rootSteps = computed(() => taskStore.steps.filter((s) => !s.parentStepId));

// 深度思考（规划期，phase='plan'）渲染源（§4.4 G1）
const thinkingOpen = ref(false);
const planThinking = computed(() => taskStore.thinkings["plan"] ?? []);
const planThinkingText = computed(() => planThinking.value.join("\n\n"));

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

.task-list {
  display: block;
}

/* 深度思考区（G1） */
.thinking-area {
  border-bottom: 1px solid rgba(255, 255, 255, 0.04);
  background: rgba(99, 102, 241, 0.04);
}

.thinking-head {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 8px 14px;
  cursor: pointer;
  user-select: none;
}

.thinking-head:hover {
  background: rgba(99, 102, 241, 0.08);
}

.thinking-caret {
  font-size: 9px;
  color: var(--text-muted);
}

.thinking-title {
  font-size: 12px;
  font-weight: 600;
  color: var(--text-primary);
}

.thinking-hint {
  margin-left: auto;
  font-size: 10px;
  color: var(--text-muted);
}

.thinking-text {
  margin: 0;
  padding: 0 14px 10px;
  font-size: 11px;
  line-height: 1.55;
  color: var(--text-muted);
  white-space: pre-wrap;
  word-break: break-word;
  max-height: 240px;
  overflow: auto;
}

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
