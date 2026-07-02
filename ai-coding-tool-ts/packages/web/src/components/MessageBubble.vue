<template>
  <div class="message-bubble" :class="[`role-${message.role}`]">
    <div class="message-header">
      <span class="role-badge">{{ roleLabel }}</span>
      <span class="message-time">{{ formatTime(message.timestamp) }}</span>
    </div>
    <div class="message-content">
      <CodeBlock v-if="hasCodeBlocks" :content="message.content" />
      <div v-else class="message-text" v-html="renderText(message.content)"></div>
    </div>
    <div v-if="message.images && message.images.length > 0" class="message-images">
      <img
        v-for="(img, idx) in message.images"
        :key="idx"
        :src="img.dataUrl"
        class="message-image"
        loading="lazy"
      />
    </div>
    <div v-if="message.toolCalls && message.toolCalls.length > 0" class="tool-calls">
      <ToolCallCard
        v-for="tc in message.toolCalls"
        :key="tc.id"
        :tool-call="tc"
      />
    </div>
    <div v-if="message.toolResults && message.toolResults.length > 0" class="tool-results">
      <div
        v-for="(tr, idx) in message.toolResults"
        :key="idx"
        class="tool-result-item"
      >
        <div class="tr-header">
          <span class="tr-status" :class="tr.result.success ? 'success' : 'error'">
            {{ tr.result.success ? "OK" : "X" }}
          </span>
          <span class="tr-name">{{ tr.name }}</span>
        </div>
        <div v-if="tr.result.output" class="tr-output">
          <pre>{{ formatResultOutput(tr.result.output) }}</pre>
        </div>
        <div v-if="tr.result.error" class="tr-error">{{ tr.result.error }}</div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from "vue";
import CodeBlock from "./CodeBlock.vue";
import ToolCallCard from "./ToolCallCard.vue";
import type { ChatMessage } from "../stores/chat";

const props = defineProps<{ message: ChatMessage }>();

const roleLabel = computed(() => {
  const labels: Record<string, string> = {
    user: "你",
    assistant: "AI",
    system: "系统",
    tool: "工具",
  };
  return labels[props.message.role] || props.message.role;
});

const hasCodeBlocks = computed(() => {
  return /```[\s\S]*?```/.test(props.message.content);
});

function formatTime(ts: number): string {
  return new Date(ts).toLocaleTimeString("zh-CN", {
    hour: "2-digit",
    minute: "2-digit",
  });
}

function renderText(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/`([^`]+)`/g, '<code class="inline-code">$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
    .replace(/\*([^*]+)\*/g, "<em>$1</em>")
    .replace(/\n/g, "<br>");
}

function formatResultOutput(output: string): string {
  try {
    const parsed = JSON.parse(output);
    if (typeof parsed.output === "string") return parsed.output;
    if (typeof parsed === "string") return parsed;
    return JSON.stringify(parsed, null, 2);
  } catch {
    return output;
  }
}
</script>

<style scoped>
.message-bubble {
  padding: 12px 0;
  border-bottom: 1px solid rgba(69, 71, 90, 0.3);
}

.message-bubble:last-child {
  border-bottom: none;
}

.message-header {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 6px;
}

.role-badge {
  font-size: 11px;
  font-weight: 600;
  text-transform: uppercase;
  padding: 2px 8px;
  border-radius: 4px;
  background: var(--bg-input);
  color: var(--text-secondary);
}

.role-assistant .role-badge {
  background: rgba(137, 180, 250, 0.15);
  color: var(--accent);
}

.role-user .role-badge {
  background: rgba(166, 227, 161, 0.15);
  color: var(--success);
}

.message-time {
  font-size: 11px;
  color: var(--text-muted);
}

.message-content {
  font-size: 14px;
  line-height: 1.6;
}

.message-text :deep(.inline-code) {
  background: var(--bg-input);
  padding: 1px 6px;
  border-radius: 4px;
  font-family: var(--font-mono);
  font-size: 13px;
  color: var(--warning);
}

.message-text :deep(strong) {
  color: var(--text-primary);
}

.message-text :deep(em) {
  color: var(--text-secondary);
}

.tool-calls {
  margin-top: 8px;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.tool-results {
  margin-top: 8px;
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 4px 0;
}

.tool-result-item {
  border: 1px solid var(--border);
  border-radius: var(--radius);
  background: var(--bg-secondary);
  font-size: 13px;
  overflow: hidden;
}

.tr-header {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 12px;
  border-bottom: 1px solid var(--border);
  background: var(--bg-tertiary);
}

.tr-status {
  font-size: 11px;
  font-weight: 700;
  width: 20px;
  height: 20px;
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: 4px;
}

.tr-status.success {
  color: var(--success);
}

.tr-status.error {
  color: var(--danger);
}

.tr-name {
  font-weight: 600;
  color: var(--text-primary);
  font-family: var(--font-mono);
  font-size: 12px;
}

.tr-output {
  padding: 8px 12px;
}

.tr-output pre {
  font-family: var(--font-mono);
  font-size: 12px;
  line-height: 1.4;
  color: var(--text-secondary);
  white-space: pre-wrap;
  word-break: break-word;
  max-height: 240px;
  overflow-y: auto;
  margin: 0;
}

.tr-error {
  padding: 8px 12px;
  color: var(--danger);
  font-size: 12px;
}

.message-images {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
  margin-top: 8px;
}

.message-image {
  max-width: 240px;
  max-height: 180px;
  border-radius: 6px;
  border: 1px solid var(--border);
  object-fit: contain;
}
</style>
