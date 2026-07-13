<template>
  <div class="message-bubble" :class="bubbleClass" :data-msg-id="itemId">
    <template v-if="isStepItem && stepItem">
      <div class="step-card" :class="`step-${stepItem.status}`">
        <div class="step-header" :class="{ clickable: hasStepBody }" @click="hasStepBody && toggleExpanded()">
          <span class="step-index">{{ stepItem.stepIndex + 1 }}</span>
          <span class="step-icon">{{ stepStatusIcon(stepItem.status) }}</span>
          <span class="step-title">{{ stepItem.title }}</span>
          <span v-if="stepItem.toolCalls.length > 0" class="step-meta">{{ stepItem.toolCalls.length }} 个工具</span>
          <span class="step-status">{{ stepStatusLabel(stepItem.status) }}</span>
          <span class="step-toggle">{{ hasStepBody ? (expanded ? '收起' : '展开') : '完成' }}</span>
        </div>

        <div v-if="hasStepBody && expanded" class="step-body">
          <div v-if="stepText" class="step-text" v-html="renderText(stepText)"></div>
          <div v-if="stepItem.toolCalls.length > 0" class="tool-results">
            <div v-for="tool in stepItem.toolCalls" :key="tool.toolCallId" class="tool-result-item">
              <div class="tr-header" :class="{ clickable: !!tool.outputText || !!tool.inputText }" @click="toggleTool(tool.toolCallId)">
                <span class="tr-status" :class="tool.status === 'error' ? 'error' : tool.status === 'success' ? 'success' : 'running'">{{ tool.status === 'running' ? '…' : tool.status === 'success' ? 'OK' : 'X' }}</span>
                <span class="tr-name">{{ tool.toolName }}</span>
                <span v-if="tool.outputText || tool.inputText || tool.errorText" class="tr-expand-icon">{{ expandedTools.has(tool.toolCallId) ? '收起' : '展开' }}</span>
              </div>
              <div v-if="expandedTools.has(tool.toolCallId)" class="tr-output-stack">
                <div v-if="tool.inputText" class="tr-block">
                  <div class="tr-block-title">输入</div>
                  <pre>{{ tool.inputText }}</pre>
                </div>
                <div v-if="tool.outputText" class="tr-block">
                  <div class="tr-block-title">输出</div>
                  <pre>{{ tool.outputText }}</pre>
                </div>
                <div v-if="tool.errorText" class="tr-error">{{ tool.errorText }}</div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </template>

    <template v-else-if="messageItem">
      <div class="message-header">
        <span class="role-badge">{{ roleLabel }}</span>
        <span class="message-time">{{ formatTime(messageItem.timestamp) }}</span>
      </div>
      <div v-if="displayMessageContent" class="message-content">
        <CodeBlock v-if="hasCodeBlocks" :content="displayMessageContent" />
        <div v-else class="message-text" v-html="renderText(displayMessageContent)"></div>
      </div>
      <div v-if="messageItem.images && messageItem.images.length > 0" class="message-images">
        <img
          v-for="(img, idx) in messageItem.images"
          :key="idx"
          :src="img.dataUrl"
          class="message-image"
          loading="lazy"
        />
      </div>
      <div v-if="messageItem.toolCalls && messageItem.toolCalls.length > 0" class="tool-calls">
        <ToolCallCard
          v-for="tc in messageItem.toolCalls"
          :key="tc.id"
          :tool-call="tc"
        />
      </div>
    </template>
  </div>
</template>

<script setup lang="ts">
import { computed, reactive, ref, watch } from "vue";
import CodeBlock from "./CodeBlock.vue";
import ToolCallCard from "./ToolCallCard.vue";
import type { ChatMessage } from "../stores/chat";
import type { TimelineItem, TimelineMessageItem, TimelineStepItem } from "../stores/timeline";

/**
 * 消息气泡（V1）— 统一渲染时间线条目：步骤节点渲染为可展开的步骤卡片
 * （含工具调用明细），消息节点渲染为带角色/时间的气泡（支持代码块与图片）。
 *
 * props：item: ChatMessage | TimelineItem（一条时间流条目）。
 * 本组件无 emits。
 */
const props = defineProps<{ item: ChatMessage | TimelineItem }>();

const expandedTools = reactive(new Set<string>());
const expanded = ref(false);

const isStepItem = computed((): boolean => (props.item as TimelineItem).kind === "step");
const stepItem = computed(() => isStepItem.value ? props.item as TimelineStepItem : null);
const messageItem = computed(() => isStepItem.value ? null : props.item as ChatMessage | TimelineMessageItem);

// 结构化消息分隔标记（与 timeline store 约定一致）
const STEP_BOUNDARY = "\u2063STEP\u2063";
const SUMMARY_BOUNDARY = "\u2063SUMMARY\u2063";

const itemId = computed(() => isStepItem.value ? stepItem.value?.stepId || "" : messageItem.value?.id || "");

const bubbleClass = computed(() => {
  if (isStepItem.value) return "role-step";
  return `role-${messageItem.value?.role || "assistant"}`;
});

const roleLabel = computed(() => {
  const role = messageItem.value?.role || "assistant";
  const labels: Record<string, string> = {
    user: "你",
    assistant: "AI",
    system: "系统",
    tool: "工具",
  };
  return labels[role] || role;
});

// 去除 STEP/SUMMARY 标记，提取「前置引导文本 + 尾部总结」作为消息正文展示
const displayMessageContent = computed(() => {
  const content = messageItem.value?.content || "";
  const summaryMarkerIndex = content.indexOf(SUMMARY_BOUNDARY);
  const beforeSummary = summaryMarkerIndex >= 0 ? content.slice(0, summaryMarkerIndex) : content;
  const afterSummary = summaryMarkerIndex >= 0 ? content.slice(summaryMarkerIndex + SUMMARY_BOUNDARY.length).trim() : "";
  const firstStepIndex = beforeSummary.indexOf(STEP_BOUNDARY);
  const leadingText = (firstStepIndex >= 0 ? beforeSummary.slice(0, firstStepIndex) : beforeSummary).trim();

  if (leadingText && afterSummary) return `${leadingText}\n\n${afterSummary}`;
  return leadingText || afterSummary;
});

const hasCodeBlocks = computed(() => /```[\s\S]*?```/.test(displayMessageContent.value));

const stepText = computed(() => stepItem.value?.streamedText?.trim() || stepItem.value?.finalSummary || "");
const hasStepBody = computed(() => !!stepText.value || !!stepItem.value?.toolCalls.length);

// 步骤卡片展开态跟随 store 中 step.expanded（初次即时同步）
watch(
  () => stepItem.value?.expanded,
  (value) => {
    expanded.value = !!value;
  },
  { immediate: true }
);

function toggleExpanded() {
  expanded.value = !expanded.value;
}

function toggleTool(toolCallId: string) {
  if (expandedTools.has(toolCallId)) {
    expandedTools.delete(toolCallId);
  } else {
    expandedTools.add(toolCallId);
  }
}

function stepStatusIcon(status: string): string {
  const icons: Record<string, string> = {
    pending: "○",
    running: "⟳",
    completed: "✓",
    failed: "✗",
    skipped: "→",
    paused: "‖",
  };
  return icons[status] || "○";
}

function stepStatusLabel(status: string): string {
  const labels: Record<string, string> = {
    pending: "待执行",
    running: "执行中",
    completed: "已完成",
    failed: "失败",
    skipped: "跳过",
    paused: "暂停",
  };
  return labels[status] || status;
}

function formatTime(ts: number): string {
  return new Date(ts).toLocaleTimeString("zh-CN", {
    hour: "2-digit",
    minute: "2-digit",
  });
}

// 轻量 Markdown 转义 + 行内 code/粗体/斜体，避免注入的同时支持简单富文本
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

.message-text :deep(.inline-code),
.step-text :deep(.inline-code) {
  background: var(--bg-input);
  padding: 1px 6px;
  border-radius: 4px;
  font-family: var(--font-mono);
  font-size: 13px;
  color: var(--warning);
}

.message-images {
  margin-top: 10px;
  display: flex;
  gap: 10px;
  flex-wrap: wrap;
}

.message-image {
  max-width: 220px;
  max-height: 180px;
  border-radius: 8px;
  border: 1px solid var(--border);
}

.tool-calls,
.tool-results {
  margin-top: 10px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.step-card {
  border: 1px solid var(--border);
  border-radius: var(--radius);
  background: var(--bg-secondary);
  overflow: hidden;
}

.step-running {
  border-color: var(--accent);
}

.step-failed {
  border-color: var(--danger);
}

.step-header {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 12px 14px;
}

.step-header.clickable {
  cursor: pointer;
}

.step-index {
  width: 22px;
  height: 22px;
  border-radius: 999px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  background: var(--bg-primary);
  color: var(--text-secondary);
  font-size: 11px;
  font-weight: 700;
}

.step-icon {
  color: var(--accent);
}

.step-title {
  flex: 1;
  min-width: 0;
  font-size: 13px;
  font-weight: 600;
  color: var(--text-primary);
}

.step-meta,
.step-status,
.step-toggle {
  font-size: 11px;
  color: var(--text-muted);
}

.step-body {
  padding: 0 14px 14px 44px;
}

.step-text {
  font-size: 13px;
  line-height: 1.7;
  color: var(--text-primary);
  margin-bottom: 10px;
}

.tool-result-item {
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--bg-primary);
}

.tr-header {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 10px 12px;
}

.tr-header.clickable {
  cursor: pointer;
}

.tr-status {
  font-size: 11px;
  font-weight: 700;
}

.tr-status.success {
  color: var(--success);
}

.tr-status.error {
  color: var(--danger);
}

.tr-status.running {
  color: var(--accent);
}

.tr-name {
  flex: 1;
  font-size: 12px;
  color: var(--text-primary);
}

.tr-expand-icon {
  font-size: 11px;
  color: var(--text-muted);
}

.tr-output-stack {
  padding: 0 12px 12px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.tr-block-title {
  font-size: 11px;
  color: var(--text-muted);
  margin-bottom: 4px;
}

.tr-block pre,
.tr-error {
  margin: 0;
  white-space: pre-wrap;
  word-break: break-word;
  font-size: 12px;
  line-height: 1.5;
  font-family: var(--font-mono);
}

.tr-block pre {
  padding: 10px;
  border-radius: 6px;
  background: var(--bg-secondary);
  color: var(--text-primary);
}

.tr-error {
  color: var(--danger);
}
</style>
