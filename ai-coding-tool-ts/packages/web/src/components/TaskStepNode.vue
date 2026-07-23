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

    <!-- 展开区：推理 / 工具调用明细 / 中断卡（§4.4 G1/G2/§4.6） -->
    <div v-if="showDetail" class="task-detail">
      <!-- 步骤推理（G1）：可折叠小字 -->
      <div v-if="reasoningItems.length" class="step-reasoning">
        <div class="reasoning-head" @click="reasoningOpen = !reasoningOpen">
          <span class="reasoning-caret">{{ reasoningOpen ? '▾' : '▸' }}</span>
          <span class="reasoning-label">推理</span>
        </div>
        <pre v-if="reasoningOpen" class="reasoning-text">{{ reasoningText }}</pre>
      </div>

      <!-- 工具调用明细（G2）：按 step.id 聚合该步工具调用 -->
      <div v-if="toolCalls.length" class="tool-calls">
        <div
          v-for="tc in toolCalls"
          :key="tc.toolCallId"
          class="tool-call"
          :class="`tc-${tc.status}`"
        >
          <div class="tc-head">
            <span class="tc-name">{{ tc.toolName }}</span>
            <span class="tc-status">
              {{ tc.status === 'success' ? '成功' : tc.status === 'error' ? '失败' : '执行中' }}
            </span>
          </div>
          <pre v-if="tc.inputText" class="tc-io tc-input">{{ tc.inputText }}</pre>
          <pre v-if="tc.outputText" class="tc-io tc-output">{{ tc.outputText }}</pre>
          <pre v-if="tc.errorText" class="tc-io tc-error">{{ tc.errorText }}</pre>
        </div>
      </div>

      <!-- 中断卡挂载（§4.6）：本步骤存在待处理中断时渲染。
           M1 去重：V3 已在对话区（ChatPanelV3，问题3/§4.3）内联唯一渲染中断卡，
           此处通过 inject('hitlInlineInChat') 关闭，避免同一中断卡双份渲染；
           V2（App.vue，未提供该标志）仍在步骤内渲染，保持兼容。 -->
      <InterruptCard
        v-if="pendingInterruptForStep && !hitlInlineInChat"
        :interrupt="pendingInterruptForStep"
      />
    </div>

    <!-- 递归渲染子步骤（P2-2 嵌套拆分） -->
    <div v-if="hasChildren && showDetail" class="task-children">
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
import { computed, inject, ref, watch } from "vue";
import { useTaskStore, type TaskStepItem } from "../stores/task";
import { useTimelineStore } from "../stores/timeline";
import InterruptCard from "./InterruptCard.vue";

// M1 去重开关：由 V3 根组件 AppV3 provide('hitlInlineInChat', true) 注入。
// true 时中断卡改由对话区（ChatPanelV3）唯一渲染，本步骤节点不再重复挂卡；
// V2（App.vue）未提供该标志，默认 false，仍在步骤内渲染，行为不变。
const hitlInlineInChat = inject<boolean>("hitlInlineInChat", false);

/**
 * TaskStepNode —— 计划步骤的递归渲染节点（P2-2）。
 * 根据 step.parentStepId 从 taskStore.steps 中查询自己的子步骤并递归渲染，
 * 形成可折叠的嵌套树。组件自引用实现递归，无需预组装树结构。
 *
 * 增强（V3）：
 *  - 自动折叠：running 自动展开，completed/failed/skipped 自动折叠为一行（§4.4 G3）；
 *    初始全部展开以展示完整计划，用户仍可手动 toggle。
 *  - 内联执行明细：展开区按 step.id 聚合工具调用（读文件/命令/输出）（§4.4 G2）。
 *  - 步骤推理：若 taskStore.thinkings[step.id] 存在，标题下显示可折叠推理小字（§4.4 G1）。
 *  - 中断卡挂载：若本步骤命中 taskStore.pendingInterrupt，渲染 InterruptCard（§4.6）。
 */
const props = defineProps<{ step: TaskStepItem; depth?: number }>();

const taskStore = useTaskStore();
const timelineStore = useTimelineStore();

// 初始展开以展示完整计划；运行时由 watch 按状态自动折叠/展开
const expanded = ref(true);
const reasoningOpen = ref(false);

const depth = computed(() => props.depth ?? 0);
const children = computed(() =>
  taskStore.steps.filter((s) => s.parentStepId === props.step.id),
);
const hasChildren = computed(() => children.value.length > 0);

// 该步骤聚合的工具调用（G2）
const toolCalls = computed(() => timelineStore.getStepToolCalls(props.step.id));

// 该步骤的推理片段（G1）
const reasoningItems = computed(() => taskStore.thinkings[props.step.id] ?? []);
const reasoningText = computed(() => reasoningItems.value.join("\n\n"));

// 该步骤命中的待处理中断（§4.6）
const pendingInterruptForStep = computed(() => {
  const pi = taskStore.pendingInterrupt;
  return pi && pi.stepId === props.step.id ? pi : null;
});
// 中断卡需强制可见，即使步骤处于折叠态
const showDetail = computed(() => expanded.value || !!pendingInterruptForStep.value);

// 自动折叠：运行态展开，终态折叠为一行（可手动回看）
watch(
  () => props.step.status,
  (s) => {
    if (s === "running") expanded.value = true;
    else if (s === "completed" || s === "failed" || s === "skipped") expanded.value = false;
  },
);

function toggle() {
  if (hasChildren.value || pendingInterruptForStep.value) {
    expanded.value = !expanded.value;
  }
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

/* 展开区：推理 / 工具明细 / 中断卡 */
.task-detail {
  padding: 4px 14px 8px 40px;
  border-left: 2px solid rgba(99, 102, 241, 0.18);
  margin-left: 18px;
}

.step-reasoning {
  margin-bottom: 6px;
}

.reasoning-head {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  cursor: pointer;
  font-size: 11px;
  color: var(--text-muted);
}

.reasoning-head:hover {
  color: var(--text-primary);
}

.reasoning-caret {
  font-size: 9px;
}

.reasoning-text {
  margin: 4px 0 0;
  padding: 6px 8px;
  font-size: 11px;
  line-height: 1.5;
  color: var(--text-muted);
  background: rgba(255, 255, 255, 0.03);
  border-radius: 6px;
  white-space: pre-wrap;
  word-break: break-word;
  max-height: 200px;
  overflow: auto;
}

.tool-calls {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.tool-call {
  border: 1px solid rgba(255, 255, 255, 0.06);
  border-radius: 6px;
  padding: 6px 8px;
  background: rgba(255, 255, 255, 0.02);
}

.tc-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.tc-name {
  font-size: 11px;
  font-weight: 600;
  color: var(--text-primary);
}

.tc-status {
  font-size: 10px;
  color: var(--text-muted);
}

.tc-success .tc-status { color: var(--success); }
.tc-error .tc-status { color: var(--danger); }

.tc-io {
  margin: 4px 0 0;
  padding: 4px 6px;
  font-size: 10px;
  line-height: 1.45;
  border-radius: 4px;
  white-space: pre-wrap;
  word-break: break-word;
  max-height: 160px;
  overflow: auto;
  background: rgba(0, 0, 0, 0.25);
  color: var(--text-muted);
}

.tc-error {
  color: var(--danger);
}

@keyframes spin {
  from { transform: rotate(0deg); }
  to { transform: rotate(360deg); }
}
</style>
