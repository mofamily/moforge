<template>
  <div class="message-bubble" :class="[`role-${message.role}`]" :data-msg-id="message.id">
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
    <div v-if="toolResultGroups" class="tool-results">
      <div v-for="(group, gIdx) in toolResultGroups" :key="gIdx" class="step-group">
        <div v-if="group.stepTitle" class="step-group-header" @click="toggleStepGroup(gIdx)">
          <span class="step-expand-icon">{{ expandedStepGroups.has(gIdx) ? '▾' : '▸' }}</span>
          <span class="step-group-title">{{ group.stepTitle }}</span>
          <span v-if="group.stepStatus" class="step-group-status" :class="`step-status-${group.stepStatus}`">{{ group.stepStatus === 'running' ? '执行中' : group.stepStatus === 'completed' ? '已完成' : group.stepStatus === 'failed' ? '失败' : '' }}</span>
        </div>
        <div v-show="expandedStepGroups.has(gIdx)" class="step-results">
          <div
            v-for="(tr, idx) in group.results"
            :key="idx"
            class="tool-result-item"
          >
            <div class="tr-header" :class="{ clickable: tr.result.output }" @click="tr.result.output && toggleTool((group.stepId || '') + '-' + idx)">
              <span class="tr-status" :class="tr.result.success ? 'success' : 'error'">
                {{ tr.result.success ? "OK" : "X" }}
              </span>
              <span class="tr-name">{{ tr.name }}</span>
              <span v-if="tr.result.output" class="tr-expand-icon">{{ expandedTools.has((group.stepId || '') + '-' + idx) ? '收起' : '展开' }}</span>
            </div>
            <div v-if="tr.result.output && expandedTools.has((group.stepId || '') + '-' + idx)" class="tr-output">
              <pre>{{ formatResultOutput(tr.result.output) }}</pre>
            </div>
            <div v-if="tr.result.error" class="tr-error">{{ tr.result.error }}</div>
          </div>
        </div>
      </div>
    </div>
    <div v-else-if="message.toolResults && message.toolResults.length > 0" class="tool-results">
      <div
        v-for="(tr, idx) in message.toolResults"
        :key="idx"
        class="tool-result-item"
      >
        <div class="tr-header" :class="{ clickable: tr.result.output }" @click="tr.result.output && toggleTool('nogroup-' + idx)">
          <span class="tr-status" :class="tr.result.success ? 'success' : 'error'">
            {{ tr.result.success ? "OK" : "X" }}
          </span>
          <span class="tr-name">{{ tr.name }}</span>
          <span v-if="tr.result.output" class="tr-expand-icon">{{ expandedTools.has('nogroup-' + idx) ? '收起' : '展开' }}</span>
        </div>
        <div v-if="tr.result.output && expandedTools.has('nogroup-' + idx)" class="tr-output">
          <pre>{{ formatResultOutput(tr.result.output) }}</pre>
        </div>
        <div v-if="tr.result.error" class="tr-error">{{ tr.result.error }}</div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, reactive } from "vue";
import CodeBlock from "./CodeBlock.vue";
import ToolCallCard from "./ToolCallCard.vue";
import { useTaskStore } from "../stores/task";
import type { ChatMessage } from "../stores/chat";

const props = defineProps<{ message: ChatMessage }>();

const taskStore = useTaskStore();
const expandedTools = reactive(new Set<string>());
const expandedStepGroups = reactive(new Set<number>());

function toggleTool(toolKey: string) {
  if (expandedTools.has(toolKey)) {
    expandedTools.delete(toolKey);
  } else {
    expandedTools.add(toolKey);
  }
}

function toggleStepGroup(idx: number) {
  if (expandedStepGroups.has(idx)) {
    expandedStepGroups.delete(idx);
  } else {
    expandedStepGroups.add(idx);
  }
}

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

interface ToolResultGroup {
  stepId?: string;
  stepTitle: string;
  stepStatus?: string;
  results: ChatMessage["toolResults"];
}

const toolResultGroups = computed((): ToolResultGroup[] | null => {
  const results = props.message.toolResults;
  if (!results || results.length === 0) return null;

  const groups: ToolResultGroup[] = [];
  let currentGroup: ToolResultGroup | null = null;
  let ungroupedResults: ChatMessage["toolResults"] = [];

  for (const tr of results) {
    if (tr.stepId) {
      if (!currentGroup || currentGroup.stepId !== tr.stepId) {
        if (ungroupedResults.length > 0 && groups.length === 0) {
          groups.push({ stepTitle: "", results: ungroupedResults });
          ungroupedResults = [];
        }
        const stepInfo = taskStore.steps.find(s => s.id === tr.stepId);
        currentGroup = {
          stepId: tr.stepId,
          stepTitle: tr.stepTitle || `步骤 ${(tr.stepIndex || 0) + 1}`,
          stepStatus: stepInfo?.status,
          results: [],
        };
        groups.push(currentGroup);
      }
      currentGroup.results.push(tr);
    } else {
      ungroupedResults.push(tr);
    }
  }

  if (ungroupedResults.length > 0 && groups.length === 0) {
    return null;
  }

  // Default expand: running steps, collapse completed/failed
  if (groups.length > 0 && expandedStepGroups.size === 0) {
    for (let i = 0; i < groups.length; i++) {
      if (groups[i].stepStatus !== 'completed' && groups[i].stepStatus !== 'failed') {
        expandedStepGroups.add(i);
      }
    }
  }

  return groups.length > 0 ? groups : null;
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

.step-group {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.step-group-header {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 12px;
  font-weight: 600;
  color: var(--accent);
  padding: 6px 10px;
  background: rgba(137, 180, 250, 0.1);
  border-radius: 4px;
  border-left: 3px solid var(--accent);
  cursor: pointer;
  user-select: none;
}

.step-group-header:hover {
  background: rgba(137, 180, 250, 0.2);
}

.step-expand-icon {
  font-size: 11px;
  width: 16px;
  text-align: center;
  flex-shrink: 0;
}

.step-group-title {
  color: var(--accent);
}

.step-group-status {
  margin-left: auto;
  font-size: 10px;
  padding: 2px 6px;
  border-radius: 3px;
  text-transform: uppercase;
}

.step-status-running {
  background: rgba(249, 226, 175, 0.2);
  color: var(--warning, #f9e2af);
}

.step-status-completed {
  background: rgba(166, 227, 161, 0.2);
  color: var(--success, #a6e3a1);
}

.step-status-failed {
  background: rgba(243, 139, 168, 0.2);
  color: var(--danger, #f38ba8);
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

.tr-header.clickable {
  cursor: pointer;
  user-select: none;
}

.tr-header.clickable:hover {
  background: var(--bg-input);
}

.tr-expand-icon {
  margin-left: auto;
  font-size: 11px;
  color: var(--text-muted);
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
