<template>
  <div class="inline-step" :class="`status-${step.status}`">
    <div class="is-head" @click="toggle">
      <span class="is-caret" :class="{ collapsed: !expanded }">›</span>
      <span class="is-icon">{{ statusIcon }}</span>
      <span class="is-title">{{ step.title }}</span>
      <span v-if="step.retryCount && step.retryCount > 0" class="is-retry">重试 {{ step.retryCount }}</span>
      <span class="is-status" :class="`s-${step.status}`">{{ statusLabel }}</span>
    </div>
    <div v-if="expanded" class="is-body">
      <div v-if="step.description" class="is-desc">{{ step.description }}</div>
      <div v-if="step.detail" class="is-detail">{{ step.detail }}</div>
      <div v-if="step.result" class="is-result">
        <span class="is-result-label">结果：</span>{{ step.result }}
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, watch } from "vue";
import type { TaskStepItem } from "../stores/task";

/**
 * InlineStepView —— 对话区内联步骤视图（问题12/§4.12）。
 * 在对话区直接展示步骤进度（标题+状态+详情+结果），用户无需翻右栏。
 * 执行中默认展开，完成后自动折叠（可点开重看）。
 */
const props = defineProps<{ step: TaskStepItem }>();

const expanded = ref(props.step.status === "running");

watch(
  () => props.step.status,
  (s) => {
    if (s === "completed" || s === "failed" || s === "skipped") {
      expanded.value = false;
    } else if (s === "running") {
      expanded.value = true;
    }
  }
);

function toggle() {
  expanded.value = !expanded.value;
}

const statusIcon = (() => {
  switch (props.step.status) {
    case "running": return "⏳";
    case "completed": return "✓";
    case "failed": return "✗";
    case "skipped": return "⊘";
    default: return "○";
  }
})();

const statusLabel = (() => {
  switch (props.step.status) {
    case "running": return "执行中";
    case "completed": return "已完成";
    case "failed": return "失败";
    case "skipped": return "已跳过";
    default: return "待执行";
  }
})();
</script>

<style scoped>
.inline-step {
  margin: 4px 0;
  border: 1px solid var(--border);
  border-radius: var(--radius);
  overflow: hidden;
  font-size: 13px;
}

.is-head {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 6px 10px;
  cursor: pointer;
  user-select: none;
  background: var(--bg-input);
}

.is-head:hover {
  background: var(--bg-hover, var(--bg-input));
}

.is-caret {
  display: inline-block;
  font-size: 12px;
  color: var(--text-muted);
  transition: transform 0.15s;
  transform: rotate(90deg);
}

.is-caret.collapsed {
  transform: rotate(0deg);
}

.is-icon {
  font-size: 14px;
}

.status-running .is-icon { color: var(--accent); }
.status-completed .is-icon { color: var(--success, #a6e3a1); }
.status-failed .is-icon { color: var(--danger, #f38ba8); }
.status-skipped .is-icon { color: var(--text-muted); }

.is-title {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--text-primary);
}

.is-retry {
  font-size: 11px;
  padding: 1px 6px;
  border-radius: 8px;
  background: rgba(249, 226, 175, 0.15);
  color: #f9e2af;
}

.is-status {
  font-size: 11px;
  font-weight: 600;
  padding: 1px 6px;
  border-radius: 8px;
}

.is-status.s-running { background: rgba(137, 180, 250, 0.15); color: var(--accent); }
.is-status.s-completed { background: rgba(166, 227, 161, 0.15); color: var(--success, #a6e3a1); }
.is-status.s-failed { background: rgba(243, 139, 168, 0.15); color: var(--danger, #f38ba8); }
.is-status.s-skipped { background: rgba(148, 163, 184, 0.15); color: var(--text-muted); }
.is-status.s-pending { background: rgba(148, 163, 184, 0.15); color: var(--text-muted); }

.is-body {
  padding: 6px 10px 8px;
  border-top: 1px solid var(--border);
  color: var(--text-secondary);
}

.is-desc {
  font-size: 12px;
  color: var(--text-muted);
  margin-bottom: 4px;
}

.is-detail {
  font-size: 12px;
  color: var(--text-secondary);
  white-space: pre-wrap;
  word-break: break-word;
}

.is-result {
  font-size: 12px;
  margin-top: 4px;
  padding-top: 4px;
  border-top: 1px solid var(--border);
  color: var(--text-secondary);
}

.is-result-label {
  font-weight: 600;
  color: var(--text-primary);
}
</style>
