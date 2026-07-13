<template>
  <details class="tool-card" :class="{ open: isOpen }" :open="isOpen">
    <summary class="tool-summary">
      <span class="tool-status" :class="statusClass">
        <template v-if="status === 'done'">&#10003;</template>
        <template v-else-if="status === 'running'">&#9679;</template>
        <template v-else-if="status === 'error'">&#10007;</template>
        <template v-else>&#9679;</template>
      </span>
      <span class="tool-name">{{ toolName }}</span>
      <span class="tool-summary-line">{{ summary }}</span>
    </summary>
    <div class="tool-detail">
      <div v-if="toolArgs" class="tool-section">
        <div class="tool-section-title">Arguments</div>
        <pre><code>{{ toolArgs }}</code></pre>
      </div>
      <div v-if="toolResult" class="tool-section">
        <div class="tool-section-title">Result</div>
        <pre><code>{{ toolResult }}</code></pre>
      </div>
    </div>
  </details>
</template>

<script setup lang="ts">
import { computed } from "vue";

/**
 * 工具调用卡片（V2）— 用原生 <details> 折叠展示单次工具调用，含状态图标、
 * 名称、一行摘要，展开后显示入参与结果。运行中（running）或显式指定时默认展开。
 *
 * props：
 * - toolName: string 工具名。
 * - status: "pending" | "running" | "done" | "error" 状态。
 * - summary?: string 顶部一行摘要。
 * - toolArgs?: string 入参文本（通常已 JSON 字符串化）。
 * - toolResult?: string 结果文本。
 * - defaultOpen?: boolean 是否默认展开。
 * 本组件无 emits。
 */
const props = defineProps<{
  toolName: string;
  status: "pending" | "running" | "done" | "error";
  summary?: string;
  toolArgs?: string;
  toolResult?: string;
  defaultOpen?: boolean;
}>();

// 运行中或显式指定时展开卡片，便于用户实时观察
const isOpen = computed(() => props.defaultOpen ?? props.status === "running");

const statusClass = computed(() => `status-${props.status}`);
</script>

<style scoped>
.tool-card {
  margin: var(--space-sm) 0;
  border: 1px solid var(--border);
  border-radius: var(--radius);
  overflow: hidden;
  background: var(--bg-input);
}

.tool-card.open {
  border-color: var(--text-muted);
}

.tool-summary {
  display: flex;
  align-items: center;
  gap: var(--space-sm);
  padding: 8px 12px;
  cursor: pointer;
  font-size: 13px;
  color: var(--text-secondary);
  user-select: none;
}

.tool-summary::-webkit-details-marker {
  display: none;
}

.tool-status {
  font-size: 10px;
  width: 18px;
  height: 18px;
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: 50%;
  flex-shrink: 0;
}

.status-done {
  color: var(--success);
  background: rgba(166, 227, 161, 0.15);
}

.status-running {
  color: var(--warning);
  background: rgba(249, 226, 175, 0.15);
  animation: pulse 1.5s infinite;
}

.status-error {
  color: var(--danger);
  background: rgba(243, 139, 168, 0.15);
}

.status-pending {
  color: var(--text-muted);
  background: rgba(108, 112, 134, 0.15);
}

.tool-name {
  font-weight: 600;
  color: var(--text-primary);
  flex-shrink: 0;
}

.tool-summary-line {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.tool-detail {
  padding: var(--space-md);
  background: var(--bg-primary);
  border-top: 1px solid var(--border);
  max-height: 240px;
  overflow: auto;
}

.tool-section {
  margin-bottom: var(--space-sm);
}

.tool-section:last-child {
  margin-bottom: 0;
}

.tool-section-title {
  font-size: 11px;
  font-weight: 600;
  color: var(--text-muted);
  text-transform: uppercase;
  margin-bottom: 4px;
}

.tool-detail pre {
  margin: 0;
  font-size: 12px;
  line-height: 1.5;
  white-space: pre-wrap;
  word-break: break-all;
}

.tool-detail code {
  color: var(--text-secondary);
  font-family: var(--font-mono);
}

@keyframes pulse {
  0%, 100% { opacity: 1; }
  50% { opacity: 0.4; }
}
</style>
