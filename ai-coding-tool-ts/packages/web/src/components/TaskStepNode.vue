<template>
  <div class="task-node" :class="nodeClasses">
    <!-- 时间线节点标记：状态色圆点 + 序号 / 状态图标 -->
    <span class="tn-marker" :class="`mk-${step.status}`">
      <span class="tn-marker-text">{{ markerText }}</span>
    </span>

    <!-- 步骤行：标题 + 状态标签 + 重试徽标 -->
    <div class="task-row" @click="toggle">
      <span v-if="hasChildren" class="expand-arrow">{{ expanded ? '▾' : '▸' }}</span>
      <span v-else class="expand-arrow-spacer"></span>
      <div class="task-body">
        <div class="task-title-row">
          <span class="task-title">{{ step.title }}</span>
          <span class="task-status-pill" :class="`sp-${step.status}`">{{ statusLabel(step.status) }}</span>
        </div>
        <div v-if="step.description" class="task-desc">{{ step.description }}</div>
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

      <!-- 工具调用明细（G2）：按 step.id 聚合该步工具调用 → 行内命令行 + 同类折叠（§6.4） -->
      <div v-if="toolCalls.length" class="tool-calls">
        <ToolCallGroup :tool-calls="toolCalls" />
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
        v-for="(child, ci) in children"
        :key="child.id"
        :step="child"
        :depth="depth + 1"
        :is-last="ci === children.length - 1"
      />
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, inject, ref, watch } from "vue";
import { useTaskStore } from "../stores/task";
import type { TaskStepItem } from "../types/task";
import { useTimelineStore } from "../stores/timeline";
import InterruptCard from "./InterruptCard.vue";
import ToolCallGroup from "./ToolCallGroup.vue";

// M1 去重开关：由 V3 根组件 AppV3 provide('hitlInlineInChat', true) 注入。
// true 时中断卡改由对话区（ChatPanelV3）唯一渲染，本步骤节点不再重复挂卡；
// V2（App.vue）未提供该标志，默认 false，仍在步骤内渲染，行为不变。
const hitlInlineInChat = inject<boolean>("hitlInlineInChat", false);

/**
 * TaskStepNode —— 计划步骤的递归渲染节点（P2-2），升级为现代时间线样式。
 * 每个节点 = 左侧状态色圆点（含序号/图标）+ 纵向连接轨 + 步骤行（标题/状态标签/重试）
 * + 可折叠展开区（推理 / 工具调用 / 中断卡）。节点自引用递归，无需预组装树结构。
 *
 * 增强（V3）：
 *  - 自动折叠：running 自动展开，completed/failed/skipped 自动折叠为一行（§4.4 G3）。
 *  - 内联执行明细：展开区按 step.id 聚合工具调用（读文件/命令/输出）（§4.4 G2）。
 *  - 步骤推理：若 taskStore.thinkings[step.id] 存在，标题下显示可折叠推理小字（§4.4 G1）。
 *  - 中断卡挂载：若本步骤命中 taskStore.pendingInterrupt，渲染 InterruptCard（§4.6）。
 */
const props = defineProps<{ step: TaskStepItem; depth?: number; isLast?: boolean }>();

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

// 时间线节点类名：状态色 + 末节点去尾轨
const nodeClasses = computed(() => ({
  [`status-${props.step.status}`]: true,
  "is-last": !!props.isLast && !hasChildren.value,
}));

// 节点标记内容：运行中转圈 / 完成✓ / 失败✗ / 跳过→ / 其余显示序号
const markerText = computed(() => {
  switch (props.step.status) {
    case "running": return "⟳";
    case "completed": return "✓";
    case "failed": return "✗";
    case "skipped": return "→";
    default: return props.step.path || String(depth.value + 1);
  }
});

// 自动展开：仅运行态自动展开；终态（completed/failed/skipped）不再自动折叠，
// 保留每步的「推理 + 工具调用明细」，使对话区任务卡完整呈现本轮执行过程
// （用户反馈的「授权后对话区空白」即源于终态自动折叠把明细收起）。
watch(
  () => props.step.status,
  (s) => {
    if (s === "running") expanded.value = true;
  },
);

function toggle() {
  if (hasChildren.value || pendingInterruptForStep.value) {
    expanded.value = !expanded.value;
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
  position: relative;
  padding-left: 34px;
}
/* 纵向连接轨：从本节点顶部贯通到底部，形成时间线脊柱 */
.task-node::before {
  content: "";
  position: absolute;
  left: 16px;
  top: 0;
  bottom: 0;
  width: 2px;
  background: var(--border);
  z-index: 0;
}
/* 运行中的节点，导轨高亮为 accent，体现进度 */
.task-node.status-running::before {
  background: rgba(var(--accent-rgb), 0.5);
}
/* 末节点（且无子节点）去掉尾部悬空轨 */
.task-node.is-last::before {
  display: none;
}

/* 状态色圆点标记 */
.tn-marker {
  position: absolute;
  left: 6px;
  top: 4px;
  width: 22px;
  height: 22px;
  border-radius: 50%;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 11px;
  font-weight: 700;
  border: 2px solid var(--border);
  background: var(--bg-primary);
  color: var(--text-muted);
  z-index: 1;
}
.mk-pending { border-color: var(--border); color: var(--text-muted); }
.mk-running {
  border-color: var(--accent);
  color: var(--accent);
  background: rgba(var(--accent-rgb), 0.12);
}
.mk-running .tn-marker-text {
  display: inline-block;
  animation: ts-spin 1.2s linear infinite;
}
.mk-completed {
  border-color: var(--success);
  color: var(--success);
  background: rgba(var(--success-rgb), 0.14);
}
.mk-failed {
  border-color: var(--danger);
  color: var(--danger);
  background: rgba(var(--danger-rgb), 0.14);
}
.mk-skipped {
  border-color: var(--text-muted);
  color: var(--text-muted);
  background: rgba(130, 140, 170, 0.12);
}

.task-row {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  cursor: pointer;
  padding: 4px 12px 4px 0;
  border-radius: 6px;
  transition: background var(--transition);
}
.task-row:hover {
  background: rgba(var(--text-muted), 0.06);
}

.expand-arrow,
.expand-arrow-spacer {
  width: 12px;
  flex-shrink: 0;
  font-size: 10px;
  color: var(--text-muted);
  margin-top: 3px;
  text-align: center;
}

.task-body {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.task-title-row {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}
.task-title {
  font-size: 12.5px;
  font-weight: 600;
  color: var(--text-primary);
  line-height: 1.4;
  word-break: break-word;
}
.task-desc {
  font-size: 11px;
  color: var(--text-muted);
  line-height: 1.45;
  word-break: break-word;
}
.task-status-pill {
  font-size: 10px;
  font-weight: 700;
  padding: 1px 8px;
  border-radius: 999px;
  flex-shrink: 0;
  white-space: nowrap;
}
.sp-running { background: rgba(var(--accent-rgb), 0.14); color: var(--accent); }
.sp-completed { background: rgba(var(--success-rgb), 0.14); color: var(--success); }
.sp-failed { background: rgba(var(--danger-rgb), 0.14); color: var(--danger); }
.sp-skipped,
.sp-pending { background: rgba(130, 140, 170, 0.16); color: var(--text-muted); }

.retry-badge {
  font-size: 10px;
  color: var(--warning);
  background: rgba(var(--warning-rgb), 0.14);
  border: 1px solid rgba(var(--warning-rgb), 0.3);
  border-radius: 999px;
  padding: 1px 6px;
  flex-shrink: 0;
  margin-top: 1px;
}

/* 展开区：推理 / 工具明细 / 中断卡，缩进到导轨右侧 */
.task-detail {
  margin: 2px 10px 10px 4px;
  padding-left: 12px;
  border-left: 2px solid var(--border);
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
  background: var(--bg-input);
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

@keyframes ts-spin {
  from { transform: rotate(0deg); }
  to { transform: rotate(360deg); }
}
</style>
