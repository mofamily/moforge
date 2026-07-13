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

/**
 * MessageBubbleV2 —— V2 版单条消息气泡组件。
 * 职责：按 msg.role 分支渲染 user / assistant / tool 三类消息；
 * assistant 消息会把 Markdown（代码块、行内代码、加粗、段落）转换为 HTML 后渲染，
 * 并挂载其关联的工具调用卡片（ToolCallCardV2）。
 *
 * 关键 props：
 * - msg：单条对话消息（内容、角色、工具调用、工具结果等）
 * - activeToolCalls：当前活动的工具调用列表，用于实时同步工具状态徽标。
 */
const props = defineProps<{
  msg: ChatMessage;
  activeToolCalls?: { id: string; name: string; status: string }[];
}>();

/**
 * 把 assistant 的 Markdown 文本转换为可安全插入的 HTML：
 * 依次处理代码块（先转义避免 XSS）、行内代码、加粗、段落与换行。
 * 注意：代码块内容先经 escapeHtml 转义，防止 LLM 输出被当作 HTML 执行。
 */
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

/** 转义 HTML 特殊字符，避免渲染由模型输出注入的标签。 */
function escapeHtml(s: string) {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/** 把时间戳格式化为「刚刚 / N 分钟前 / N 小时前 / 月日 时分」的相对时间。 */
function formatTime(ts: number) {
  const d = new Date(ts);
  const now = new Date();
  const diff = now.getTime() - d.getTime();
  if (diff < 60000) return "刚刚";
  if (diff < 3600000) return `${Math.floor(diff / 60000)} 分钟前`;
  if (diff < 86400000) return `${Math.floor(diff / 3600000)} 小时前`;
  return `${d.getMonth() + 1}/${d.getDate()} ${d.getHours().toString().padStart(2, "0")}:${d.getMinutes().toString().padStart(2, "0")}`;
}

/** 根据活动工具调用列表，推导某工具调用卡片应展示的状态（pending/running/done/error）。 */
function getToolStatus(toolCallId: string): "pending" | "running" | "done" | "error" {
  if (!props.activeToolCalls) return "done";
  const atc = props.activeToolCalls.find((t) => t.id === toolCallId);
  if (!atc) return "done";
  if (atc.status === "running") return "running";
  if (atc.status === "error" || atc.status === "failed") return "error";
  return "done";
}

/** 从工具调用参数里提取路径/URL 作为摘要；无结构化参数时截断原文。 */
function getToolSummary(tc: { function: { name: string; arguments: string } }) {
  try {
    const args = JSON.parse(tc.function.arguments);
    const path = args.filePath || args.path || args.url || "";
    if (path) return `${tc.function.name}: ${path}`;
  } catch {}
  const raw = tc.function.arguments;
  return raw.length > 40 ? raw.slice(0, 40) + "..." : raw;
}

/** 从 msg.toolResults 里取对应工具名的结果，返回输出或错误信息。 */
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
