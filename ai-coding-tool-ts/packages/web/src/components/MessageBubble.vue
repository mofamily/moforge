<template>
  <div class="message-bubble" :class="[`role-${message.role}`]" :data-msg-id="message.id">
    <div class="message-header">
      <span class="role-badge">{{ roleLabel }}</span>
      <span class="message-time">{{ formatTime(message.timestamp) }}</span>
    </div>
    <template v-if="stepSections && stepSections.length > 0">
      <!-- 单步骤：扁平化布局，去掉外层 step 折叠 -->
      <template v-if="stepSections.length === 1">
        <div v-for="(section, si) in stepSections" :key="si">
          <div v-if="section.text && hasCodeBlockInText(section.text)" class="message-content">
            <CodeBlock :content="section.text" />
          </div>
          <div v-else-if="section.text" class="message-content">
            <div class="message-text" v-html="renderText(section.text)"></div>
          </div>
          <div class="step-label">
            <span class="sp-icon" :class="'icon-' + section.status">{{ stepStatusIcon(section.status) }}</span>
            <span class="step-label-title">{{ section.title }}</span>
            <span v-if="section.status === 'running'" class="step-label-running">运行中...</span>
          </div>
          <div v-if="section.results && section.results.length > 0" class="tool-results">
            <div v-for="tr in section.results" :key="tr._key" class="tool-result-item">
              <div class="tr-header" :class="{ clickable: tr.result.output }" @click="tr.result.output && toggleTool(tr._key)">
                <span class="tr-status" :class="tr.result.success ? 'success' : 'error'">
                  {{ tr.result.success ? "OK" : "X" }}
                </span>
                <span class="tr-name">{{ tr.name }}</span>
                <span v-if="tr.result.output" class="tr-expand-icon">{{ expandedTools.has(tr._key) ? '收起' : '展开' }}</span>
              </div>
              <div v-if="tr.result.output && expandedTools.has(tr._key)" class="tr-output">
                <pre>{{ formatResultOutput(tr.result.output) }}</pre>
              </div>
              <div v-if="tr.result.error" class="tr-error">{{ tr.result.error }}</div>
            </div>
          </div>
        </div>
      </template>

      <!-- 多步骤：保留可折叠的 step panel -->
      <template v-else>
        <div
          v-for="(section, si) in stepSections"
          :key="si"
          class="step-panel"
          :class="{ 'step-expanded': isStepExpanded(section), 'step-running': section.status === 'running' }"
        >
          <div class="sp-header" @click="toggleStepCollapse(section.stepId)">
            <span class="sp-icon" :class="'icon-' + section.status">{{ stepStatusIcon(section.status) }}</span>
            <span class="sp-title">{{ section.title }}</span>
            <span v-if="!isStepExpanded(section) && section.summary" class="sp-summary">{{ section.summary }}</span>
            <span class="sp-toggle">{{ isStepExpanded(section) ? '收起' : '展开' }}</span>
          </div>
          <div v-show="isStepExpanded(section)" class="sp-body">
            <div v-if="section.text && hasCodeBlockInText(section.text)" class="message-content">
              <CodeBlock :content="section.text" />
            </div>
            <div v-else-if="section.text" class="message-content">
              <div class="message-text" v-html="renderText(section.text)"></div>
            </div>
            <div v-if="section.results && section.results.length > 0" class="tool-results">
              <div v-for="tr in section.results" :key="tr._key" class="tool-result-item">
                <div class="tr-header" :class="{ clickable: tr.result.output }" @click="tr.result.output && toggleTool(tr._key)">
                  <span class="tr-status" :class="tr.result.success ? 'success' : 'error'">
                    {{ tr.result.success ? "OK" : "X" }}
                  </span>
                  <span class="tr-name">{{ tr.name }}</span>
                  <span v-if="tr.result.output" class="tr-expand-icon">{{ expandedTools.has(tr._key) ? '收起' : '展开' }}</span>
                </div>
                <div v-if="tr.result.output && expandedTools.has(tr._key)" class="tr-output">
                  <pre>{{ formatResultOutput(tr.result.output) }}</pre>
                </div>
                <div v-if="tr.result.error" class="tr-error">{{ tr.result.error }}</div>
              </div>
            </div>
          </div>
        </div>
      </template>

      <div v-if="unmatchedResults && unmatchedResults.length > 0" class="tool-results" style="margin-top:8px">
        <div
          v-for="(tr, idx) in unmatchedResults"
          :key="'unmatch-' + idx"
          class="tool-result-item"
        >
          <div class="tr-header" :class="{ clickable: tr.result.output }" @click="tr.result.output && toggleTool('unmatch-' + idx)">
            <span class="tr-status" :class="tr.result.success ? 'success' : 'error'">
              {{ tr.result.success ? "OK" : "X" }}
            </span>
            <span class="tr-name">{{ tr.name }}</span>
            <span v-if="tr.result.output" class="tr-expand-icon">{{ expandedTools.has('unmatch-' + idx) ? '收起' : '展开' }}</span>
          </div>
          <div v-if="tr.result.output && expandedTools.has('unmatch-' + idx)" class="tr-output">
            <pre>{{ formatResultOutput(tr.result.output) }}</pre>
          </div>
          <div v-if="tr.result.error" class="tr-error">{{ tr.result.error }}</div>
        </div>
      </div>
    </template>
    <template v-else>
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
    </template>
  </div>
</template>

<script setup lang="ts">
import { computed, reactive, watch } from "vue";
import CodeBlock from "./CodeBlock.vue";
import ToolCallCard from "./ToolCallCard.vue";
import { useTaskStore } from "../stores/task";
import type { ChatMessage } from "../stores/chat";

const props = defineProps<{ message: ChatMessage }>();
const taskStore = useTaskStore();

const expandedTools = reactive(new Set<string>());
const manualCollapse = reactive(new Map<string, boolean>());

function toggleTool(toolKey: string) {
  if (expandedTools.has(toolKey)) {
    expandedTools.delete(toolKey);
  } else {
    expandedTools.add(toolKey);
  }
}

function toggleStepCollapse(stepId: string) {
  const current = isStepExpandedRaw(stepId);
  manualCollapse.set(stepId, !current);
}

function isStepExpandedRaw(stepId: string): boolean {
  const step = taskStore.steps.find((s) => s.id === stepId);
  if (!step) return true;
  if (manualCollapse.has(stepId)) return manualCollapse.get(stepId)!;
  return step.status === "running";
}

function isStepExpanded(section: { stepId: string }) {
  return isStepExpandedRaw(section.stepId);
}

function stepStatusIcon(status: string): string {
  const icons: Record<string, string> = {
    pending: "○",
    running: "●",
    completed: "✓",
    failed: "✗",
    skipped: "−",
  };
  return icons[status] || "○";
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

function hasCodeBlockInText(text: string): boolean {
  return /```[\s\S]*?```/.test(text);
}

interface StepSection {
  stepId: string;
  title: string;
  text: string;
  summary: string;
  status: string;
  results: Array<NonNullable<ChatMessage["toolResults"]>[number] & { _key: string }>;
}

const stepSections = computed((): StepSection[] | null => {
  const results = props.message.toolResults || [];

  const groups: Record<string, typeof results> = {};
  for (const r of results) {
    const key = r.stepId;
    if (!key) continue;
    if (!groups[key]) groups[key] = [];
    groups[key].push(r);
  }

  const stepIds = Object.keys(groups);
  if (stepIds.length === 0) return null;

  const content = props.message.content || "";
  const stepTexts = splitContentBySteps(content, stepIds);

  return stepIds.map((stepId, i) => {
    const step = taskStore.steps.find((s) => s.id === stepId);
    const firstResult = groups[stepId][0];
    const title = step?.title || firstResult.stepTitle || `步骤 ${(firstResult.stepIndex ?? i) + 1}`;
    const status = step?.status || "completed";
    const text = stepTexts[i] || "";
    const summary = text.length > 60 ? text.slice(0, 60) + "..." : (text || title);

    return {
      stepId,
      title,
      text,
      summary,
      status,
      results: groups[stepId].map((r, j) => ({ ...r, _key: `${stepId}-${j}` })),
    };
  });
});

function splitContentBySteps(content: string, stepIds: string[]): string[] {
  if (stepIds.length <= 1) return [content];

  const titles = stepIds.map((id) => {
    const step = taskStore.steps.find((s) => s.id === id);
    return step?.title || "";
  }).filter(Boolean);

  if (titles.length === 0) return [content];

  const parts: string[] = [];
  let remaining = content;

  for (let i = 0; i < titles.length; i++) {
    const title = titles[i];
    const escaped = title.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    // 匹配 **标题: 详情** 或 **标题**
    const marker = new RegExp(`\\*\\*${escaped}(?:\\s*:\\s*[^*]+)?\\*\\*`);

    const match = remaining.match(marker);
    if (match && match.index !== undefined) {
      parts.push(remaining.slice(0, match.index).trim());
      remaining = remaining.slice(match.index + match[0].length);
    } else if (i === 0) {
      parts.push(remaining.trim());
      remaining = "";
    }
  }

  if (remaining.trim()) {
    parts.push(remaining.trim());
  }

  while (parts.length < stepIds.length) {
    parts.push("");
  }

  return parts;
}

const unmatchedResults = computed(() => {
  const results = props.message.toolResults || [];
  return results.filter((r) => !r.stepId);
});

// 消息停止流式输出后，清除手动折叠状态（让已完成步骤自动收起）
watch(
  () => props.message.streaming,
  (val) => {
    if (!val) {
      manualCollapse.clear();
    }
  }
);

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

.step-panel {
  margin-top: 8px;
  border: 1px solid var(--border);
  border-radius: var(--radius);
  overflow: hidden;
  background: var(--bg-secondary);
}

.step-panel.step-running {
  border-color: var(--accent);
}

.sp-header {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 12px;
  background: var(--bg-tertiary);
  cursor: pointer;
  user-select: none;
  transition: background var(--transition);
}

.sp-header:hover {
  background: var(--bg-input);
}

.sp-icon {
  flex-shrink: 0;
  width: 18px;
  height: 18px;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 12px;
  font-weight: 700;
  border-radius: 4px;
}

.sp-icon.icon-pending { color: var(--text-muted); background: var(--bg-input); }
.sp-icon.icon-running { color: var(--accent); background: rgba(137, 180, 250, 0.15); }
.sp-icon.icon-completed { color: var(--success); background: rgba(166, 227, 161, 0.15); }
.sp-icon.icon-failed { color: var(--danger); background: rgba(239, 68, 68, 0.12); }
.sp-icon.icon-skipped { color: var(--text-muted); background: var(--bg-input); }

.sp-title {
  font-size: 13px;
  font-weight: 600;
  color: var(--text-primary);
  white-space: nowrap;
}

.sp-summary {
  flex: 1;
  font-size: 11px;
  color: var(--text-muted);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  min-width: 0;
}

.sp-toggle {
  flex-shrink: 0;
  font-size: 11px;
  color: var(--text-muted);
  padding: 2px 6px;
  border-radius: 3px;
  background: var(--bg-input);
}

.sp-body {
  padding: 8px 12px;
  border-top: 1px solid var(--border);
  background: var(--bg-secondary);
}

/* 单步骤扁平化布局的轻量步骤标签 */
.step-label {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 6px 0;
  font-size: 12px;
}

.step-label-title {
  font-weight: 600;
  color: var(--success);
}

.step-label-running {
  font-size: 11px;
  color: var(--accent);
  animation: pulse 1.5s ease-in-out infinite;
}

@keyframes pulse {
  0%, 100% { opacity: 1; }
  50% { opacity: 0.5; }
}

.tool-results {
  margin-top: 6px;
  display: flex;
  flex-direction: column;
  gap: 4px;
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
