<template>
  <div class="message-row" :class="msg.role">
    <div v-if="msg.role === 'user'" class="user-bubble">
      <div class="bubble-content">{{ msg.content }}</div>
      <span class="bubble-time">{{ formatTime(msg.timestamp) }}</span>
    </div>

    <div v-else-if="msg.role === 'assistant'" class="assistant-block">
      <div class="markdown-body" v-html="renderedContent" />

      <div v-if="msg.toolCalls?.length" class="tool-calls-section">
        <ToolCallCard
          v-for="tc in msg.toolCalls"
          :key="tc.id"
          :tool-name="tc.function.name"
          :status="getToolStatus(tc.id)"
          :summary="getToolSummary(tc)"
          :tool-args="tc.function.arguments"
          :tool-result="getToolResult(tc.function.name)"
        />
      </div>

      <span class="bubble-time">{{ formatTime(msg.timestamp) }}</span>
    </div>

    <div v-else-if="msg.role === 'tool'" class="tool-message">
      <span class="tool-label">Tool: </span>
      <pre><code>{{ msg.content }}</code></pre>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from "vue";
import ToolCallCard from "./ToolCallCardV2.vue";
import type { ChatMessage } from "../stores/chat";

const props = defineProps<{
  msg: ChatMessage;
  activeToolCalls?: { id: string; name: string; status: string }[];
}>();

const renderedContent = computed(() => {
  let text = props.msg.content || "";
  text = text.replace(/```(\w+)?\n([\s\S]*?)```/g,
    (_: string, lang: string, code: string) =>
      `<pre class="code-block"><code class="language-${lang || ''}">${escapeHtml(code)}</code></pre>`
  );
  text = text.replace(/`([^`]+)`/g, '<code class="inline-code">$1</code>');
  text = text.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
  text = text.replace(/\n\n/g, '</p><p>');
  text = text.replace(/\n/g, '<br>');
  return `<p>${text}</p>`;
});

function escapeHtml(s: string) {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function formatTime(ts: number) {
  const d = new Date(ts);
  const now = new Date();
  const diff = now.getTime() - d.getTime();
  if (diff < 60000) return "刚刚";
  if (diff < 3600000) return `${Math.floor(diff / 60000)} 分钟前`;
  if (diff < 86400000) return `${Math.floor(diff / 3600000)} 小时前`;
  return `${d.getMonth() + 1}/${d.getDate()} ${d.getHours().toString().padStart(2, "0")}:${d.getMinutes().toString().padStart(2, "0")}`;
}

function getToolStatus(toolCallId: string): "pending" | "running" | "done" | "error" {
  if (!props.activeToolCalls) return "done";
  const atc = props.activeToolCalls.find((t) => t.id === toolCallId);
  if (!atc) return "done";
  if (atc.status === "running") return "running";
  if (atc.status === "error" || atc.status === "failed") return "error";
  return "done";
}

function getToolSummary(tc: { function: { name: string; arguments: string } }) {
  try {
    const args = JSON.parse(tc.function.arguments);
    const path = args.filePath || args.path || args.url || "";
    if (path) return `${tc.function.name}: ${path}`;
  } catch {}
  const raw = tc.function.arguments;
  return raw.length > 40 ? raw.slice(0, 40) + "..." : raw;
}

function getToolResult(toolName: string) {
  if (!props.msg.toolResults) return undefined;
  const tr = props.msg.toolResults.find((r) => r.name === toolName);
  if (!tr) return undefined;
  if (tr.result.success) return tr.result.output || "Success";
  return tr.result.error || "Failed";
}
</script>

<style scoped>
.message-row {
  padding: var(--space-sm) var(--space-xl);
  animation: fadeIn 0.2s ease;
}

.message-row.user {
  display: flex;
  justify-content: flex-end;
}

.user-bubble {
  display: inline-flex;
  flex-direction: column;
  align-items: flex-end;
  max-width: 70%;
}

.user-bubble .bubble-content {
  background: var(--bg-input);
  color: var(--text-primary);
  border-radius: 16px 16px 4px 16px;
  padding: 10px 16px;
  font-size: 14px;
  line-height: 1.5;
  white-space: pre-wrap;
  word-break: break-word;
}

.assistant-block {
  max-width: 85%;
}

.assistant-block :deep(p) {
  margin-bottom: 4px;
  font-size: 14px;
  line-height: 1.7;
  color: var(--text-primary);
}

.assistant-block :deep(.code-block) {
  background: var(--bg-input);
  border: 1px solid var(--border);
  border-radius: var(--radius);
  padding: var(--space-md);
  margin: var(--space-sm) 0;
  overflow-x: auto;
  font-family: var(--font-mono);
  font-size: 13px;
  line-height: 1.5;
}

.assistant-block :deep(.code-block code) {
  color: var(--text-secondary);
}

.assistant-block :deep(.inline-code) {
  background: var(--bg-input);
  padding: 1px 6px;
  border-radius: 4px;
  font-family: var(--font-mono);
  font-size: 13px;
  color: var(--accent);
}

.assistant-block :deep(strong) {
  color: var(--text-primary);
}

.tool-calls-section {
  margin: var(--space-sm) 0;
}

.bubble-time {
  font-size: 11px;
  color: var(--text-muted);
  margin-top: 4px;
  display: block;
}

.tool-message {
  padding: var(--space-sm) var(--space-md);
  font-size: 12px;
  color: var(--text-muted);
}

.tool-message pre {
  margin: 4px 0 0;
  white-space: pre-wrap;
  word-break: break-all;
}

.tool-label {
  font-weight: 600;
  color: var(--text-muted);
}

@keyframes fadeIn {
  from { opacity: 0; transform: translateY(4px); }
  to { opacity: 1; transform: translateY(0); }
}
</style>
