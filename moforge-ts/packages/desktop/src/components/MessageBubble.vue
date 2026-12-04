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
    <div v-if="message.toolCalls && message.toolCalls.length > 0" class="tool-calls">
      <ToolCallCard
        v-for="tc in message.toolCalls"
        :key="tc.id"
        :tool-call="tc"
      />
    </div>
  </div>
</template>

<script setup lang="ts">
/**
 * MessageBubble — 单条聊天消息气泡。
 *
 * 组件职责：根据 message.role 渲染角色标签与时间；正文若含 ```代码块``` 则交给 CodeBlock 渲染，
 * 否则用 renderText 做轻量 Markdown（行内代码、加粗、斜体、换行）后展示；
 * 若消息携带 toolCalls，则在气泡底部逐个渲染 ToolCallCard。
 *
 * 关键 props:
 *  - message: ChatMessage  一条聊天消息（来自 chat store）
 */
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
</style>
