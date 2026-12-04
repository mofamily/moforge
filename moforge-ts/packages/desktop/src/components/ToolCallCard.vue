<template>
  <div class="tool-call-card" :class="`status-${status}`">
    <div class="tc-header">
      <span class="tc-icon">{{ statusIcon }}</span>
      <span class="tc-name">{{ toolCall.function.name }}</span>
      <span class="tc-status">{{ statusLabel }}</span>
    </div>
    <div v-if="parsedArgs" class="tc-args">
      <code>{{ formatArgs() }}</code>
    </div>
    <div v-if="result !== null" class="tc-result">
      <div v-if="result.success" class="result-success">
        <pre>{{ truncatedOutput }}</pre>
      </div>
      <div v-else class="result-error">
        {{ result.error || "执行失败" }}
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
/**
 * ToolCallCard — 单次工具调用结果卡片。
 *
 * 组件职责：展示一次工具调用的名称、运行状态（执行中 / 完成 / 失败）、
 * 入参（解析后最多展示前 3 个键值对）与执行结果（成功输出前 2000 字符截断，失败展示错误）。
 *
 * 关键 props:
 *  - toolCall: ToolCall                   工具调用描述（名称 + 入参 JSON 字符串）
 *  - status?: running|success|error       运行态，缺省视为 success
 *  - result?: { success, output, error? } | null  执行结果
 */
import { computed } from "vue";
import type { ToolCall } from "@moforge/core";

const props = defineProps<{
  toolCall: ToolCall;
  status?: "running" | "success" | "error";
  result?: { success: boolean; output: string; error?: string } | null;
}>();

const status = computed(() => props.status || "success");
const result = computed(() => props.result ?? null);

const statusIcon = computed(() => {
  const icons: Record<string, string> = {
    running: ">",
    success: "OK",
    error: "X",
  };
  return icons[status.value] || "?";
});

const statusLabel = computed(() => {
  const labels: Record<string, string> = {
    running: "执行中",
    success: "完成",
    error: "失败",
  };
  return labels[status.value] || "";
});

const parsedArgs = computed(() => {
  try {
    return JSON.parse(props.toolCall.function.arguments);
  } catch {
    return null;
  }
});

function formatArgs(): string {
  if (!parsedArgs.value) return props.toolCall.function.arguments;
  const entries = Object.entries(parsedArgs.value).slice(0, 3);
  return entries.map(([k, v]) => `${k}: ${JSON.stringify(v)}`).join(", ");
}

const truncatedOutput = computed(() => {
  if (!result.value?.output) return "";
  const max = 2000;
  const out = result.value.output;
  return out.length > max ? out.slice(0, max) + "\n...(已截断)" : out;
});
</script>

<style scoped>
.tool-call-card {
  border: 1px solid var(--border);
  border-radius: var(--radius);
  padding: 10px 14px;
  background: var(--bg-secondary);
  font-size: 13px;
}

.tool-call-card.status-running {
  border-color: var(--accent);
}

.tool-call-card.status-error {
  border-color: var(--danger);
}

.tc-header {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 6px;
}

.tc-icon {
  font-size: 11px;
  font-weight: 700;
  width: 20px;
  height: 20px;
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: 4px;
}

.status-running .tc-icon { color: var(--accent); }
.status-success .tc-icon { color: var(--success); }
.status-error .tc-icon { color: var(--danger); }

.tc-name {
  font-weight: 600;
  color: var(--text-primary);
  font-family: var(--font-mono);
  font-size: 12px;
}

.tc-status {
  font-size: 11px;
  color: var(--text-muted);
  margin-left: auto;
}

.tc-args {
  margin-top: 4px;
}

.tc-args code {
  font-family: var(--font-mono);
  font-size: 12px;
  color: var(--text-secondary);
  background: var(--bg-input);
  padding: 2px 6px;
  border-radius: 3px;
}

.tc-result {
  margin-top: 8px;
}

.result-success pre {
  font-family: var(--font-mono);
  font-size: 12px;
  line-height: 1.4;
  color: var(--text-secondary);
  white-space: pre-wrap;
  word-break: break-word;
  max-height: 300px;
  overflow-y: auto;
  padding: 8px;
  background: var(--bg-input);
  border-radius: 4px;
}

.result-error {
  color: var(--danger);
  font-size: 12px;
}
</style>
