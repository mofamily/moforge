<template>
  <div v-if="taskStore.plan" class="task-panel">
    <div class="task-header">{{ planActive ? "任务执行" : "最近一次任务拆分" }}<span class="tp-step-count">{{ taskStore.steps.length }} 步 · {{ rootSteps.length }} 组任务<template v-if="!planActive"> · {{ planStatusLabel }}</template></span></div>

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
        <template v-for="(root, i) in rootSteps" :key="root.id">
          <!-- #138a：顶层任务可展开查看其全部子步骤（回应「对话 47 步 vs 面板 8 组」） -->
          <div
            class="tl-row clickable"
            :class="`st-${root.status}`"
            @click="toggleExpand(root.id)"
          >
            <span class="tl-arrow" :class="{ open: expandedTasks.has(root.id) }">▸</span>
            <span class="tl-index">{{ i + 1 }}</span>
            <span class="tl-title">{{ root.title }}</span>
            <span v-if="childCount(root.id)" class="tl-sub">{{ childCount(root.id) }} 子步</span>
            <span class="tl-status" :class="`sp-${root.status}`">{{ statusLabel(root.status) }}</span>
          </div>
          <div v-if="expandedTasks.has(root.id)" class="tl-children">
            <div
              v-for="c in descendantsOf(root.id)"
              :key="c.id"
              class="tl-row tl-child"
              :class="`st-${c.status}`"
              :style="{ paddingLeft: 14 + (c.depth - 1) * 14 + 'px' }"
            >
              <span class="tl-index">{{ c.path }}</span>
              <span class="tl-title">{{ c.title }}</span>
              <span class="tl-status" :class="`sp-${c.status}`">{{ statusLabel(c.status) }}</span>
            </div>
            <div v-if="!descendantsOf(root.id).length" class="tl-empty">该任务无子步骤</div>
          </div>
        </template>
      </div>


    </div>
  </div>

  <!-- #167：规划进行中——展示模型已生成的步骤预览，边生成边长出，正式计划到达后自动替换 -->
  <div v-else-if="planning && taskStore.planPreview.length" class="task-panel task-panel-preview">
    <div class="task-header">任务拆解中<span class="tp-step-count">已生成 {{ taskStore.planPreview.length }} 步…</span></div>
    <div class="preview-list">
      <div
        v-for="(p, i) in taskStore.planPreview"
        :key="`${p.index}-${i}`"
        class="preview-row"
        :class="{ 'is-last': i === taskStore.planPreview.length - 1 && planning }"
      >
        <span class="preview-index">{{ i + 1 }}</span>
        <span class="preview-title">{{ p.description }}</span>
      </div>
    </div>
    <div class="preview-foot">步骤仍在生成，完成后自动切换为正式计划</div>
  </div>

  <!-- P2-1 简单任务态：无 Plan 但在当前会话完成过一次助手回复时，展示「已完成」卡片，避免面板空白 -->
  <div v-else-if="taskStore.simpleTaskDone" class="task-panel">
    <div class="task-header">任务执行</div>
    <div class="simple-task-card">
      <span class="simple-icon">✓</span>
      <span class="simple-text">本轮无需拆解</span>
    </div>
    <div class="tp-history-hint">
      本轮由 Agent 直接执行、未生成步骤计划；本会话历史拆分仍保存在数据库。
      <button class="tp-history-btn" @click="loadHistoryPlan">查看历史计划</button>
    </div>
  </div>

  <!-- 问题5：空态 — 既无 plan 也未完成简单任务时，给出引导文案 -->
  <div v-else class="task-panel task-panel-empty">
    <div class="task-header">任务执行</div>
    <div class="empty-hint">
      <el-icon :size="20"><List /></el-icon>
      <!-- #165：区分「正在等模型返回步骤」与「本轮确实不拆步」，
           旧文案两种情况都写「暂无任务」，与执行流的阶段标签对不上，看起来像功能坏了 -->
      <p>{{ planning ? "正在拆解任务…" : "暂无任务" }}</p>
      <span>{{ planning
        ? "已把需求交给模型做意图分析与步骤规划，清单返回后自动列在这里（复杂任务通常需十几秒到数分钟）。"
        : "Agent 会把复杂需求拆成多步在此展示，简单对话不会展开。" }}</span>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, reactive } from "vue";
import { useTaskStore } from "../stores/task";
import { useAgent } from "../composables/useAgent";
import { List } from "@element-plus/icons-vue";
import { ElMessage } from "element-plus";
import { chatApi } from "../api/chat";
import { useSessionStore } from "../stores/session";

/**
 * TaskPanel —— 计划监控面板（侧边栏底部）。
 * 职责：仅展示当前任务的「顶层拆分任务列表」（粗粒度），含进度条与步骤统计；
 * 暂停/计划确认横幅与 G4 结构化总结卡片保留。详细的每个步骤（思考/工具调用/响应）
 * 由对话区执行过程（ChatPanelV3 内联的 AgentActivity）承载，右栏不再重复展开（用户反馈：右栏只展示大体列表）。
 */
const taskStore = useTaskStore();
const { planConfirmResponse, isRunning } = useAgent();
const sessionStore = useSessionStore();
/** #203 E：区分「本轮正在跑的计划」与「本会话最近一次（已结束）的历史计划」 */
const planActive = computed(() => taskStore.plan?.status === "running" || taskStore.plan?.status === "pending");
const planStatusLabel = computed(() => {
  switch (taskStore.plan?.status) {
    case "completed": return "已完成";
    case "cancelled": return "已取消";
    case "failed": return "失败";
    default: return taskStore.plan?.status || "已结束";
  }
});
/** #203 E：不刷新页面即可回看本会话历史拆分（接口已返回 35 步 / 7 组） */
async function loadHistoryPlan() {
  const sid = sessionStore.activeSessionId;
  if (!sid) return;
  try {
    const snap = await chatApi.getTaskState(sid);
    if (!snap.plan) { ElMessage.info("该会话暂无历史任务拆分"); return; }
    taskStore.hydratePlan(
      { planId: snap.plan.id, status: snap.plan.status },
      (snap.steps as any[]).map((st: any) => ({
        id: st.id, title: st.title, description: st.description || "",
        status: st.status, safety: st.safety, complexity: st.complexity,
        dependencies: [], detail: st.result_summary || undefined,
        result: st.result_summary || undefined,
        parentStepId: st.parent_step_id ?? undefined,
        depth: st.depth ?? 0, path: st.path ?? "",
      })),
      false,
    );
  } catch {
    ElMessage.warning("历史计划加载失败");
  }
}
/** #165：正在运行但还没有 plan = 规划进行中（区别于本轮被判定为简单对话、不会拆步） */
const planning = computed(() => Boolean(isRunning?.value) && !taskStore.plan);
const completedCount = computed(() => taskStore.steps.filter((step) => step.status === "completed").length);
/** 顶层步骤（无 parentStepId），即拆分后的大体任务清单。 */
const rootSteps = computed(() => taskStore.steps.filter((s) => !s.parentStepId));

/** #138a：顶层任务展开状态（展开后可见对应子步骤，回应「47 步 vs 8 组」） */
const expandedTasks = reactive(new Set<string>());
function toggleExpand(id: string) {
  if (expandedTasks.has(id)) expandedTasks.delete(id);
  else expandedTasks.add(id);
}
/** #138a：某顶层任务的全部子步骤（含深层，按 step_index 排序） */
function descendantsOf(id: string) {
  const out: typeof taskStore.steps = [];
  const walk = (pid: string) => {
    const direct = taskStore.steps.filter((s) => s.parentStepId === pid).sort((a, b) => a.step_index - b.step_index);
    for (const d of direct) {
      out.push(d);
      walk(d.id);
    }
  };
  walk(id);
  return out;
}
function childCount(id: string): number {
  return descendantsOf(id).length;
}

// 结构化总结（G4）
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

/* #167：规划期的步骤预览清单（最后一行扫光 = 仍在生成） */
.task-panel-preview .preview-list {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 10px 12px;
  overflow-y: auto;
}
.preview-row {
  display: flex;
  align-items: baseline;
  gap: 8px;
  font-size: 12px;
  color: var(--text-secondary);
  line-height: 1.5;
}
.preview-index {
  flex-shrink: 0;
  min-width: 18px;
  font-size: 11px;
  color: var(--text-muted);
  font-variant-numeric: tabular-nums;
}
.preview-title {
  word-break: break-word;
}
.preview-row.is-last .preview-title {
  background: linear-gradient(90deg, var(--text-muted) 0%, var(--text-secondary) 50%, var(--text-muted) 100%);
  background-size: 200% 100%;
  -webkit-background-clip: text;
  background-clip: text;
  color: transparent;
  animation: tp-preview-shimmer 1.4s linear infinite;
}
@keyframes tp-preview-shimmer {
  from { background-position: 200% 0; }
  to { background-position: -200% 0; }
}
.preview-foot {
  padding: 8px 12px 12px;
  font-size: 11px;
  color: var(--text-muted);
  text-align: center;
}

/* #138a：顶层任务可点击展开（箭头/子步徽标/子步列表） */
.tl-row.clickable {
  cursor: pointer;
}
.tl-row.clickable:hover {
  background: var(--bg-input);
}
.tl-arrow {
  font-size: 10px;
  color: var(--text-muted);
  transition: transform 0.2s;
  flex-shrink: 0;
}
.tl-arrow.open {
  transform: rotate(90deg);
}
.tl-sub {
  font-size: 11px;
  color: var(--text-muted);
  white-space: nowrap;
}
.tl-children {
  border-left: 2px solid var(--border);
  margin: 2px 0 4px;
  padding-left: 6px;
}
.tl-row.tl-child {
  padding: 5px 8px;
  font-size: 12px;
}
.tl-row.tl-child .tl-title {
  font-weight: 400;
}
.tl-empty {
  font-size: 11px;
  color: var(--text-muted);
  padding: 4px 8px;
}

/* #135：任务面板头部步骤计数（回应「对话 47 步 vs 面板 8 组」的口径差异） */
.tp-step-count {
  margin-left: auto;
  font-size: 11px;
  font-weight: 400;
  color: var(--text-muted);
}
</style>

<style>
/* #203 E：历史计划入口说明 */
.tp-history-hint {
  padding: 4px 14px 12px;
  font-size: 11px;
  line-height: 1.6;
  color: var(--text-muted);
}
.tp-history-btn {
  display: block;
  margin-top: 8px;
  padding: 4px 10px;
  font-size: 11px;
  color: var(--accent);
  background: var(--bg-input);
  border: 1px solid var(--border);
  border-radius: 4px;
  cursor: pointer;
}
.tp-history-btn:hover { border-color: var(--accent); }
</style>
