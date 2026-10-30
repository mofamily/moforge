<template>
  <div v-if="hasTask" class="agent-task-card" :class="`st-${statusKey}`">
    <!-- 任务卡头：名称 / 进度 N/M / 状态 / 成本 / 收起 -->
    <div class="task-card-head" @click="cardOpen = !cardOpen">
      <span class="tch-caret">{{ cardOpen ? '▾' : '▸' }}</span>
      <span class="tch-icon">📋</span>
      <span class="tch-title">{{ title }}</span>
      <span class="tch-progress">
        <span class="tch-progress-bar">
          <span class="tch-progress-fill" :style="{ width: `${progressPct}%` }"></span>
        </span>
        <span class="tch-progress-text">{{ doneCount }}/{{ totalCount }}</span>
      </span>
      <span v-if="cost" class="tch-cost" :class="costClass" :title="costTitle">
        {{ costLabel }}
      </span>
      <button
        v-if="sessionId"
        class="tch-replay"
        title="重放本次任务的完整事件流（§10.4）"
        @click.stop="replayOpen = true"
      >▶ 重放</button>
      <span class="tch-status" :class="`s-${statusKey}`">{{ statusLabel }}</span>
    </div>

    <!-- 两层目录展示（§2.5）：层1 = projectPath（agent 绑定目录）；层2 = workspaceDir（任务隔离子目录） -->
    <div v-if="projectPath" class="tc-dirs">
      <span class="tc-dir" :title="`项目工作根（agent 绑定目录）：${projectPath}`">📁 {{ projectPath }}</span>
      <span v-if="taskDir" class="tc-dir tc-dir-task" :title="`任务隔离目录：${taskDir}`">└ {{ taskDirName }}</span>
      <button class="tc-open-dir" title="在文件管理器中打开任务目录" @click.stop="openDir">打开目录</button>
    </div>

    <!-- 停滞告警（§10.7） -->
    <div v-if="stuckWarning" class="tc-stuck">
      ⚠️ {{ stuckWarning }}
      <button class="tc-stuck-btn" @click="agent.cancelSession()">停止任务</button>
    </div>

    <div v-if="cardOpen" class="task-card-body">
      <!-- 规划期深度思考（G1，复用 thinking(plan)）+ 📌 标注 -->
      <div v-if="planThinking" class="tc-thinking">
        <div class="tc-thinking-head" @click="thinkingOpen = !thinkingOpen">
          <span class="tc-thinking-caret">{{ thinkingOpen ? '▾' : '▸' }}</span>
          <span class="tc-thinking-label">🧠 深度思考</span>
          <span class="tc-thinking-meta">{{ planThinking.length }} 字</span>
          <button class="tc-pin" title="标注这段思考并沉淀到长期记忆（§6.8）" @click.stop="pinThinking">📌</button>
        </div>
        <pre v-if="thinkingOpen" class="tc-thinking-text">{{ planThinking }}</pre>
      </div>

      <!-- 文件改动（§6.10 Inline Diff 逐条 accept/reject） -->
      <div v-if="fileDiffs.length" class="tc-diffs">
        <div class="tc-diffs-head" @click="diffsOpen = !diffsOpen">
          <span class="tc-thinking-caret">{{ diffsOpen ? '▾' : '▸' }}</span>
          <span class="tc-thinking-label">📝 文件改动（{{ fileDiffs.length }}）</span>
        </div>
        <div v-if="diffsOpen" class="tc-diffs-body">
          <DiffView
            v-for="d in fileDiffs"
            :key="d.path"
            :path="d.path"
            :operation="d.operation"
            :old-content="d.oldContent"
            :new-content="d.newContent"
            :diff="d.diff"
            :additions="d.additions"
            :deletions="d.deletions"
            :session-id="sessionId"
            @applied="onDiffApplied(d)"
            @cancelled="() => {}"
          />
        </div>
      </div>

      <!-- 步骤树（递归，复用 TaskStepNode；含行内工具命令 + Response 预览） -->
      <div class="tc-steps">
        <TaskStepNode
          v-for="(step, si) in rootSteps"
          :key="step.id"
          :step="step"
          :depth="0"
          :is-last="si === rootSteps.length - 1"
        />
      </div>
    </div>

    <!-- 一键重放覆盖层（§10.4） -->
    <ReplayOverlay v-if="replayOpen && sessionId" :session-id="sessionId" @close="replayOpen = false" />
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { ElMessage } from "element-plus";
import { useTaskStore } from "../stores/task";
import { useAgent } from "../composables/useAgent";
import { useSessionStore } from "../stores/session";
import { sessionApi } from "../api/session";
import TaskStepNode from "./TaskStepNode.vue";
import DiffView from "./DiffView.vue";
import ReplayOverlay from "./ReplayOverlay.vue";

/**
 * TaskCard —— 主对话流的「任务卡」（§4.1 根任务容器）。
 * 把一个计划（Plan）渲染为一张卡片：头部（名称/进度/状态/成本/收起）
 * + 规划期深度思考 + 文件改动(Inline Diff) + 递归步骤树（TaskStepNode，内含行内工具命令与 Response 预览）。
 * 取代原先弱点 InlineStepView（仅标题+状态），提供「思考 → 步骤 → 命令」递归可视链。
 */
const taskStore = useTaskStore();
const agent = useAgent();
const sessionStore = useSessionStore();

const cardOpen = ref(true);
const thinkingOpen = ref(false);
const diffsOpen = ref(true);
const replayOpen = ref(false);

const sessionId = computed(() => sessionStore.activeSessionId || "");

const hasTask = computed(() => !!taskStore.plan && taskStore.steps.length > 0);

// ---- 两层目录展示（§2.5）----
/** 当前激活会话的元信息（含层1 projectPath / 层2 workspaceDir） */
const activeSession = computed(() =>
  sessionStore.sessions.find((s) => s.id === sessionStore.activeSessionId),
);
/** 层1：项目工作根（agent 绑定目录） */
const projectPath = computed(() => activeSession.value?.projectPath || "");
/** 层2：任务隔离子目录（与层1 相同或为空时不重复展示） */
const taskDir = computed(() => {
  const d = (activeSession.value as { workspaceDir?: string } | undefined)?.workspaceDir || "";
  return d && d !== projectPath.value ? d : "";
});
/** 层2 末级目录名（完整路径过长，缩短展示，全路径放 title） */
const taskDirName = computed(
  () => taskDir.value.replace(/\\/g, "/").split("/").filter(Boolean).pop() || "",
);
/** 在系统文件管理器中打开任务目录。与 agent cwd 对齐：优先层1 projectPath，workspaceDir（层2）仅作回退。 */
async function openDir() {
  const target = projectPath.value || taskDir.value;
  if (!target) return;
  try {
    const res = await sessionApi.openInExplorer(target);
    if (res.isEmpty) {
      ElMessage.info("目录已打开，但当前为空（该会话可能尚未在此目录产生文件）");
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    ElMessage.error(`打开目录失败：${msg}`);
    console.error("[TaskCard] 打开目录失败:", err);
  }
}

/** 根步骤（parentStepId 为空）；若后端未标嵌套则退化为全部步骤 */
const rootSteps = computed(() => {
  const roots = taskStore.steps.filter((s) => !s.parentStepId);
  return roots.length > 0 ? roots : taskStore.steps;
});

const totalCount = computed(() => taskStore.steps.length);
const doneCount = computed(
  () => taskStore.steps.filter((s) => s.status === "completed" || s.status === "failed" || s.status === "skipped").length,
);
const progressPct = computed(() => (totalCount.value ? Math.round((doneCount.value / totalCount.value) * 100) : 0));

const title = computed(() => `任务计划（共 ${totalCount.value} 步）`);

/** 规划期思考（taskStore.thinkings['plan']，G1；步骤期推理在各步骤节点内展示） */
const planThinking = computed(() => (taskStore.thinkings["plan"] || []).join("\n\n"));

/** 成本/停滞（§10.7）：真实成本来自 cost_update 事件 */
const cost = computed(() => taskStore.cost);
const costTokens = computed(() => (cost.value ? cost.value.inputTokens + cost.value.outputTokens : 0));
const costLabel = computed(() => {
  if (!cost.value) return "";
  const usd = cost.value.estimatedCostUsd;
  const costStr = usd >= 0.01 ? `¥${(usd * 7.2).toFixed(2)}` : `${(usd * 7.2 * 100).toFixed(1)}分`;
  return `${costStr} · ${(costTokens.value / 1000).toFixed(1)}k tok`;
});
const costClass = computed(() => {
  if (!cost.value) return "";
  // 超过 5 万 token 视为高成本（橙/红）
  if (costTokens.value > 80000) return "cost-danger";
  if (costTokens.value > 40000) return "cost-warn";
  return "cost-ok";
});
const costTitle = computed(() =>
  cost.value
    ? `输入 ${cost.value.inputTokens} / 输出 ${cost.value.outputTokens} token（${
        cost.value.tokensSource === "measured"
          ? "接口实测"
          : cost.value.tokensSource === "mixed"
            ? "实测+估算混合"
            : "字符估算"
      }），估算 $${cost.value.estimatedCostUsd.toFixed(4)}`
    : "",
);

const stuckWarning = computed(() => taskStore.stuckWarning);
const fileDiffs = computed(() => taskStore.fileDiffs);

/** 📌 标注规划期思考（§6.8） */
async function pinThinking() {
  if (!planThinking.value) return;
  try {
    await fetch("/api/chat/thoughts", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ sessionId: sessionId.value, content: planThinking.value, category: "plan" }),
    });
    ElMessage.success("已标注并沉淀到长期记忆 📌");
  } catch (e: any) {
    ElMessage.error("标注失败：" + (e?.message || e));
  }
}

function onDiffApplied(d: { path: string }) {
  // 应用后从列表移除该文件改动（已落盘）
  taskStore.fileDiffs = taskStore.fileDiffs.filter((f) => f.path !== d.path);
}

// §10.6 快捷键信号响应：Ctrl+. 折叠 / Ctrl+Enter 标注 / Ctrl+R 重放
watch(() => taskStore.sigCollapse, () => { cardOpen.value = !cardOpen.value; });
watch(() => taskStore.sigPin, () => { if (planThinking.value) pinThinking(); });
watch(() => taskStore.sigReplay, () => { if (sessionId.value) replayOpen.value = true; });

const statusKey = computed(() => {
  if (taskStore.paused) return "paused";
  const st = taskStore.plan?.status;
  if (st === "completed") return "completed";
  if (st === "cancelled") return "cancelled";
  if (taskStore.steps.some((s) => s.status === "failed")) return "failed";
  if (taskStore.steps.some((s) => s.status === "running")) return "running";
  return "running";
});
const statusLabel = computed(() => {
  switch (statusKey.value) {
    case "paused": return "已暂停";
    case "completed": return "已完成";
    case "cancelled": return "已取消";
    case "failed": return "有失败";
    default: return "执行中";
  }
});
</script>

<style scoped>
.agent-task-card {
  margin: 8px 0;
  max-width: 85%;
  align-self: flex-start;
  border: 1px solid var(--border);
  border-left: 3px solid var(--accent, #3b82f6);
  border-radius: 8px;
  background: var(--bg-secondary, var(--bg-input));
  overflow: hidden;
}
.agent-task-card.st-completed { border-left-color: var(--success, #16a34a); }
.agent-task-card.st-failed { border-left-color: var(--danger, #dc2626); }
.agent-task-card.st-paused { border-left-color: var(--warning, #f59e0b); }

.task-card-head {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 12px;
  cursor: pointer;
  user-select: none;
  font-size: 13px;
}
.task-card-head:hover {
  background: rgba(0, 0, 0, 0.02);
}
.tch-caret {
  font-size: 11px;
  color: var(--text-muted);
}
.tch-icon {
  font-size: 14px;
}
.tch-title {
  font-weight: 600;
  color: var(--text-primary);
  flex-shrink: 0;
}
.tch-progress {
  display: flex;
  align-items: center;
  gap: 6px;
  flex: 1;
  min-width: 0;
}
.tch-progress-bar {
  flex: 1;
  max-width: 120px;
  height: 5px;
  border-radius: 3px;
  background: var(--bg-input);
  overflow: hidden;
}
.tch-progress-fill {
  display: block;
  height: 100%;
  border-radius: 3px;
  background: var(--accent, #3b82f6);
  transition: width 0.3s;
}
.st-completed .tch-progress-fill { background: var(--success, #16a34a); }
.tch-progress-text {
  font-size: 11px;
  color: var(--text-muted);
  flex-shrink: 0;
}
.tch-cost {
  font-size: 11px;
  color: var(--text-muted);
  background: var(--bg-input);
  border: 1px solid var(--border);
  border-radius: 999px;
  padding: 1px 8px;
  flex-shrink: 0;
}

/* 两层目录行（§2.5）：层1 projectPath + 层2 workspaceDir + 打开目录按钮 */
.tc-dirs {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 4px 12px;
  border-bottom: 1px solid var(--border);
  font-size: 11px;
  color: var(--text-muted);
  overflow: hidden;
}
.tc-dir {
  font-family: var(--font-mono, monospace);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  max-width: 45%;
}
.tc-dir-task {
  opacity: 0.8;
}
.tc-open-dir {
  margin-left: auto;
  flex-shrink: 0;
  border: 1px solid var(--border);
  background: var(--bg-input);
  color: var(--text-secondary);
  border-radius: 4px;
  font-size: 11px;
  padding: 1px 8px;
  cursor: pointer;
}
.tc-open-dir:hover {
  color: var(--accent, #3b82f6);
  border-color: var(--accent, #3b82f6);
}
.tch-cost.cost-ok { color: var(--cost-ok, #16a34a); border-color: rgba(22, 163, 74, 0.3); }
.tch-cost.cost-warn { color: var(--cost-warn, #f59e0b); border-color: rgba(245, 158, 11, 0.4); }
.tch-cost.cost-danger { color: var(--cost-danger, #dc2626); border-color: rgba(220, 38, 38, 0.4); }

.tch-replay {
  flex-shrink: 0;
  border: 1px solid var(--border);
  background: transparent;
  color: var(--text-muted);
  border-radius: 5px;
  font-size: 11px;
  padding: 2px 8px;
  cursor: pointer;
}
.tch-replay:hover { color: var(--accent, #3b82f6); border-color: var(--accent, #3b82f6); }

.tc-stuck {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 6px 12px;
  background: rgba(245, 158, 11, 0.12);
  color: var(--warning, #f59e0b);
  font-size: 12px;
  border-bottom: 1px solid var(--border);
}
.tc-stuck-btn {
  margin-left: auto;
  border: 1px solid var(--danger, #dc2626);
  background: transparent;
  color: var(--danger, #dc2626);
  border-radius: 6px;
  padding: 2px 10px;
  cursor: pointer;
  font-size: 12px;
}
.tc-pin {
  margin-left: auto;
  border: none;
  background: transparent;
  cursor: pointer;
  font-size: 13px;
  opacity: 0.6;
}
.tc-pin:hover { opacity: 1; }
.tc-diffs { margin-bottom: 8px; border: 1px solid var(--border); border-radius: 6px; background: var(--bg-input); overflow: hidden; }
.tc-diffs-head {
  display: flex; align-items: center; gap: 6px; padding: 5px 9px; cursor: pointer;
  user-select: none; font-size: 12px; color: var(--text-secondary);
}
.tc-diffs-head:hover { background: rgba(0, 0, 0, 0.03); }
.tc-diffs-body { padding: 6px; display: flex; flex-direction: column; gap: 6px; }
.tch-status {
  font-size: 11px;
  font-weight: 600;
  padding: 1px 8px;
  border-radius: 8px;
  flex-shrink: 0;
}
.tch-status.s-running { background: rgba(59, 130, 246, 0.12); color: var(--accent, #3b82f6); }
.tch-status.s-completed { background: rgba(22, 163, 74, 0.12); color: var(--success, #16a34a); }
.tch-status.s-failed { background: rgba(220, 38, 38, 0.12); color: var(--danger, #dc2626); }
.tch-status.s-paused { background: rgba(245, 158, 11, 0.12); color: var(--warning, #f59e0b); }
.tch-status.s-cancelled { background: rgba(148, 163, 184, 0.12); color: var(--text-muted); }

.task-card-body {
  border-top: 1px solid var(--border);
  padding: 8px 10px;
}
.tc-thinking {
  margin-bottom: 8px;
  border: 1px solid var(--border);
  border-radius: 6px;
  background: var(--bg-input);
  overflow: hidden;
}
.tc-thinking-head {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 5px 9px;
  cursor: pointer;
  user-select: none;
  font-size: 12px;
  color: var(--text-secondary);
}
.tc-thinking-head:hover { background: rgba(0, 0, 0, 0.03); }
.tc-thinking-caret { font-size: 10px; color: var(--text-muted); }
.tc-thinking-label { font-weight: 600; color: var(--text-primary); }
.tc-thinking-meta { margin-left: auto; font-size: 10px; color: var(--text-muted); }
.tc-thinking-text {
  margin: 0;
  padding: 7px 10px;
  max-height: 220px;
  overflow: auto;
  white-space: pre-wrap;
  word-break: break-word;
  font-family: var(--font-mono);
  font-size: 12px;
  line-height: 1.6;
  color: var(--text-secondary);
  border-top: 1px solid var(--border);
}
.tc-steps {
  display: flex;
  flex-direction: column;
}
</style>
