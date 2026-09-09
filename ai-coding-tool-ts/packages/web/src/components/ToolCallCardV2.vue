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
        <div class="tool-section-title">
          Result
          <span v-if="isResultObj" class="tool-result-badge" :class="resultSuccess ? 'ok' : 'bad'">
            {{ resultSuccess ? '成功' : '失败' }}
          </span>
          <button class="tool-copy" @click="copyResult" title="复制结果">复制</button>
        </div>
        <pre><code>{{ shouldCollapse && !expanded ? collapsedText : resultText }}</code></pre>
        <button v-if="shouldCollapse" class="tool-toggle" @click="expanded = !expanded">
          {{ expanded ? '收起' : '展开全部' }}
        </button>
      </div>
    </div>
  </details>
</template>

<script setup lang="ts">
import { computed, ref } from "vue";

/**
 * 工具调用卡片（V2）— 用原生 <details> 折叠展示单次工具调用，含状态图标、
 * 名称、一行摘要，展开后显示入参与结果。运行中（running）或显式指定时默认展开。
 *
 * props：
 * - toolName: string 工具名。
 * - status: "pending" | "running" | "done" | "error" 状态。
 * - summary?: string 顶部一行摘要。
 * - toolArgs?: string 入参文本（通常已 JSON 字符串化）。
 * - toolResult?: string | { success: boolean; output?: string; error?: string } 结果文本或结构化结果。
 * - defaultOpen?: boolean 是否默认展开。
 * 本组件无 emits。
 */
const props = defineProps<{
  toolName: string;
  status: "pending" | "running" | "done" | "error";
  summary?: string;
  toolArgs?: string;
  toolResult?: string | { success: boolean; output?: string; error?: string };
  defaultOpen?: boolean;
}>();

// 运行中或显式指定时展开卡片，便于用户实时观察
const isOpen = computed(() => props.defaultOpen ?? props.status === "running");

const statusClass = computed(() => `status-${props.status}`);

/** 结果是否为结构化对象（含成功/失败标记） */
const isResultObj = computed(() => typeof props.toolResult === "object" && props.toolResult !== null);

/** 结果统一为字符串文本（供复制与展示） */
const resultText = computed(() => {
  const r = props.toolResult;
  if (!r) return "";
  if (typeof r === "string") return r;
  if (r.success) return r.output || "Success";
  return r.error || r.output || "Failed";
});

/** 结构化结果是否成功（字符串结果默认视为成功） */
const resultSuccess = computed(() => {
  const r = props.toolResult;
  if (typeof r === "string" || !r) return true;
  return r.success;
});

/** 超长结果自动折叠，提供「展开全部」 */
const expanded = ref(false);
const shouldCollapse = computed(() => resultText.value.length > 1200);
const collapsedText = computed(() => resultText.value.slice(0, 1200) + "\n…（已截断，点击展开全部）");

/** 复制结果到剪贴板 */
function copyResult() {
  try {
    navigator.clipboard?.writeText(resultText.value);
  } catch { /* ignore */ }
}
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
  max-height: 320px;
  overflow: auto;
}

.tool-section {
  margin-bottom: var(--space-sm);
}

.tool-section:last-child {
  margin-bottom: 0;
}

.tool-section-title {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 11px;
  font-weight: 600;
  color: var(--text-muted);
  text-transform: uppercase;
  margin-bottom: 4px;
}

.tool-result-badge {
  font-size: 10px;
  font-weight: 700;
  padding: 1px 7px;
  border-radius: 999px;
  text-transform: none;
}
.tool-result-badge.ok {
  color: var(--success);
  background: rgba(166, 227, 161, 0.18);
}
.tool-result-badge.bad {
  color: var(--danger);
  background: rgba(243, 139, 168, 0.18);
}

.tool-copy {
  margin-left: auto;
  font-size: 11px;
  font-weight: 500;
  color: var(--text-secondary);
  background: transparent;
  border: 1px solid var(--border);
  border-radius: 6px;
  padding: 1px 8px;
  cursor: pointer;
}
.tool-copy:hover {
  color: var(--accent);
  border-color: var(--accent);
}

.tool-toggle {
  margin-top: 4px;
  font-size: 11px;
  color: var(--text-secondary);
  background: transparent;
  border: none;
  cursor: pointer;
  text-decoration: underline;
}
.tool-toggle:hover {
  color: var(--accent);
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
