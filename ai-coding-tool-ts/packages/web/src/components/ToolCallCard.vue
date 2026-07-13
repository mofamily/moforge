<template>
  <div class="tool-call-card" :class="[`status-${status}`, `risk-${riskLevel}`]">
    <div class="tc-header">
      <span class="tc-icon">{{ statusIcon }}</span>
      <span class="tc-name">{{ toolCall.function.name }}</span>
      <span v-if="riskLevel && riskLevel !== 'safe'" class="tc-risk-badge" :class="`risk-${riskLevel}`">
        {{ riskLabel }}
      </span>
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
import { computed } from "vue";
import type { ToolCall } from "@ai-tool/core";

/**
 * 工具调用卡片（V1）— 展示单次工具调用的名称、状态、风险等级、入参与结果。
 *
 * props：
 * - toolCall: ToolCall 工具调用原始数据（含 function.name/arguments）。
 * - status?: "running" | "success" | "error" 执行状态（缺省视为成功）。
 * - result?: 执行结果（success/output/error）。
 * - riskLevel?: string 风险等级（safe/moderate/dangerous）。
 * 本组件无 emits。
 */
const props = defineProps<{
  toolCall: ToolCall;
  status?: "running" | "success" | "error";
  result?: { success: boolean; output: string; error?: string } | null;
  riskLevel?: string;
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

const riskLabel = computed(() => {
  const labels: Record<string, string> = {
    moderate: "中风险",
    dangerous: "高风险",
  };
  return labels[props.riskLevel || ""] || props.riskLevel;
});

// 解析工具入参 JSON，失败时回退到原始字符串
const parsedArgs = computed(() => {
  try {
    return JSON.parse(props.toolCall.function.arguments);
  } catch {
    return null;
  }
});

// 取前 3 个入参字段拼成一行摘要
function formatArgs(): string {
  if (!parsedArgs.value) return props.toolCall.function.arguments;
  const entries = Object.entries(parsedArgs.value).slice(0, 3);
  return entries.map(([k, v]) => `${k}: ${JSON.stringify(v)}`).join(", ");
}

// 结果输出超 2000 字符截断，避免长文本撑爆卡片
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

.tc-risk-badge {
  font-size: 10px;
  padding: 1px 6px;
  border-radius: 3px;
  font-weight: 600;
  text-transform: uppercase;
}

.tc-risk-badge.risk-moderate {
  color: #f59e0b;
  background: rgba(245, 158, 11, 0.12);
}

.tc-risk-badge.risk-dangerous {
  color: var(--danger);
  background: rgba(239, 68, 68, 0.12);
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
