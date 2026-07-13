<template>
  <div class="chat-panel" :class="{ 'chat-panel--centered': !hasWorkspace }">
    <div v-if="hasWorkspace" class="chat-content-row">
      <div class="messages-container" ref="messagesEl">
        <div v-if="sessionStore.switchError" class="error-banner">
          {{ sessionStore.switchError }}
        </div>
        <div v-if="renderItems.length === 0" class="empty-state">
          <div class="empty-icon">+</div>
          <p class="empty-title">开始新的对话</p>
          <p class="empty-desc">输入你的编程需求，AI 助手将帮你完成代码操作</p>
        </div>
        <MessageBubble
          v-for="entry in renderItems"
          :key="entry.kind === 'step' ? `step-${entry.stepId}` : entry.id"
          :item="entry"
        />
        <div v-if="chatStore.isStreaming" class="streaming-indicator">
          正在生成...
        </div>
      </div>
      <div v-if="renderItems.length > 0" class="chat-history-panel">
        <div class="chp-header">对话记录</div>
        <div class="chp-items" ref="historyEl">
          <div
            v-for="(entry, idx) in conversationEntries"
            :key="idx"
            class="chp-item"
            :class="{ active: activeEntryIndex === idx }"
            @click="scrollToMessage(entry.msgId)"
          >
            <span class="chp-role">{{ entry.role === 'user' ? 'Q' : 'A' }}</span>
            <span class="chp-text">{{ entry.preview }}</span>
          </div>
        </div>
      </div>
    </div>

    <div v-if="hasWorkspace && chatStore.activeToolCalls.length > 0" class="active-tools-area">
      <div
        v-for="tc in chatStore.activeToolCalls"
        :key="tc.id"
        class="active-tool-item"
        :class="`tool-${tc.status}`"
      >
        <span class="tool-status-icon">{{ toolStatusIcon(tc.status) }}</span>
        <span class="tool-name">{{ tc.name }}</span>
      </div>
    </div>

    <AgentStatusBar
      v-if="hasWorkspace"
      :is-running="agent.isRunning.value"
      :elapsed="agent.elapsed.value"
      :active-tool-name="agent.activeToolName.value"
      :active-tool-status="agent.activeToolStatus.value"
      @cancel="handleCancel"
    />

    <div class="input-area" :class="{ 'input-area--centered': !hasWorkspace }">
      <div v-if="!hasWorkspace" class="center-content">
        <div class="center-brand">
          <svg class="center-logo" viewBox="0 0 64 64" fill="none">
            <rect x="4" y="4" width="56" height="56" rx="16" stroke="currentColor" stroke-width="2.5"/>
            <path d="M20 44V20l12 8-12 8" fill="currentColor" opacity="0.8"/>
            <path d="M34 44V28h5l7 12V28" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/>
          </svg>
        </div>
        <h2 class="center-title">需要我做什么？</h2>
        <p class="center-desc">描述你的编程任务，我会自动分析项目并开始工作</p>
      </div>
      <div class="input-row" :class="{ 'input-row--card': !hasWorkspace }">
        <textarea
          ref="inputEl"
          v-model="inputText"
          class="message-input"
          :class="{ 'message-input--large': !hasWorkspace }"
          :placeholder="inputPlaceholder"
          :disabled="agent.isRunning.value"
          rows="1"
          @keydown.enter.exact.prevent="handleSend"
          @keydown.enter.shift.exact="inputText += '\n'"
          @input="autoResize"
          @paste="handlePaste"
        ></textarea>
        <button
          class="send-button"
          :class="{ 'send-button--large': !hasWorkspace }"
          :disabled="!inputText.trim() || agent.isRunning.value"
          @click="handleSend"
          :title="agent.isRunning.value ? '正在运行中' : '发送消息'"
        >
          <span v-if="agent.isRunning.value" class="stop-icon">&#9632;</span>
          <svg v-else class="send-icon" viewBox="0 0 24 24" fill="none">
            <path d="M5 12h14m0 0l-6-6m6 6l-6 6" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
          </svg>
        </button>
      </div>
    </div>

    <div v-if="hasWorkspace && chatStore.selectedImages.length > 0" class="image-preview-area">
      <div v-for="img in chatStore.selectedImages" :key="img.id" class="image-thumb">
        <img :src="img.dataUrl" :alt="img.file.name" />
        <button class="image-remove-btn" @click="chatStore.removeImage(img.id)">&times;</button>
      </div>
    </div>

    <div class="input-toolbar" :class="{ 'input-toolbar--centered': !hasWorkspace }">
      <label class="upload-btn" title="上传图片">
        &#128444;
        <input type="file" accept="image/*" multiple hidden @change="handleImageSelect" />
      </label>
    </div>
    <div v-if="agent.error.value" class="error-bar">
      <span>{{ agent.error.value }}</span>
      <button class="error-dismiss" @click="agent.clearError()">X</button>
    </div>



    <div v-if="taskStore.planConfirming" class="inline-confirm-bar plan-confirm">
      <span class="icb-icon risk-moderate">?</span>
      <div class="icb-body">
        <span class="icb-tool">计划确认</span>
        <span class="icb-msg">AI 已生成执行计划，共 {{ taskStore.planConfirmStepsCount || '?' }} 个步骤。{{ taskStore.planConfirmPendingCount > 0 ? `其中 ${taskStore.planConfirmPendingCount} 个有风险需确认。` : '' }}是否开始执行？</span>
      </div>
      <div class="icb-actions">
        <button class="icb-deny" @click="handlePlanReject">拒绝</button>
        <button class="icb-approve" @click="handlePlanApprove">确认执行</button>
      </div>
    </div>

    <div v-if="chatStore.pendingConfirmation" class="inline-confirm-bar">
      <span class="icb-icon" :class="`risk-${chatStore.pendingConfirmation.riskLevel}`">!</span>
      <div class="icb-body">
        <span class="icb-tool">{{ chatStore.pendingConfirmation.toolName }}</span>
        <span class="icb-msg">等待确认: {{ chatStore.pendingConfirmation.message.slice(0, 120) }}</span>
      </div>
      <div class="icb-actions">
        <button class="icb-deny" @click="handleConfirmCancel">拒绝</button>
        <button class="icb-approve" @click="handleConfirmApprove">允许</button>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, nextTick, onMounted, onUnmounted, computed, watch } from "vue";
import MessageBubble from "./MessageBubble.vue";
import AgentStatusBar from "./AgentStatusBar.vue";
import { useChatStore } from "../stores/chat";
import { useAgent } from "../composables/useAgent";
import { useSettingsStore } from "../stores/settings";
import { useProjectStore } from "../stores/project";
import { useSessionStore } from "../stores/session";
import { useTaskStore } from "../stores/task";
import { useTimelineStore } from "../stores/timeline";

/**
 * 聊天面板（V1）— 消息流 + 右侧对话记录导航 + 输入区 + 进行中工具/状态条/
 * 计划确认与危险工具确认条。无 props；通过各 store 与 agent 串联交互。
 */
const chatStore = useChatStore();
const agent = useAgent();
const settingsStore = useSettingsStore();
const projectStore = useProjectStore();
const sessionStore = useSessionStore();
const taskStore = useTaskStore();
const timelineStore = useTimelineStore();

const inputText = ref("");
const inputEl = ref<HTMLTextAreaElement>();
const messagesEl = ref<HTMLElement>();
const historyEl = ref<HTMLElement>();
const activeEntryIndex = ref<number | null>(null);

const hasWorkspace = computed(() => !!projectStore.rootPath);

interface ConversationEntry {
  msgId: string;
  role: string;
  preview: string;
}

// 由消息条目派生对话记录列表（仅 user/assistant，取前 40 字作预览）
const conversationEntries = computed<ConversationEntry[]>(() => {
  return renderItems.value
    .filter((entry: any) => entry.kind === 'message' && (entry.role === 'user' || entry.role === 'assistant'))
    .map((entry: any) => ({
      msgId: entry.id,
      role: entry.role,
      preview: entry.content.slice(0, 40).replace(/\n/g, ' ') + (entry.content.length > 40 ? '...' : '') || (entry.role === 'user' ? '(图片)' : ''),
    }));
});

// 优先渲染时间线（含步骤节点）；时间线为空时退化为普通消息列表（剔除 tool 消息）
const visibleMessages = computed(() => chatStore.messages.filter((m) => m.role !== 'tool'));
const renderItems = computed(() => {
  if (timelineStore.items.length > 0) {
    return timelineStore.items.filter((entry: any) => entry.kind !== 'step' || entry.visible !== false);
  }
  return visibleMessages.value.map((message) => ({ kind: 'message' as const, ...message }));
});

function scrollToMessage(msgId: string) {
  const container = messagesEl.value;
  if (!container) return;
  const target = container.querySelector(`[data-msg-id="${msgId}"]`);
  if (target) {
    target.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
  const entryIdx = conversationEntries.value.findIndex(e => e.msgId === msgId);
  activeEntryIndex.value = entryIdx >= 0 ? entryIdx : null;
}

const inputPlaceholder = computed(() => {
  const provider = settingsStore.activeProvider;
  if (!provider) return "请先在设置中配置模型...";
  return `向 ${provider.name} (${provider.model}) 提问...`;
});

onMounted(() => {
  agent.initialize();
});

// 消息数量或最后一条内容变化时，自动滚到底部
watch(
  () => chatStore.messages.length,
  () => { nextTick(() => scrollToBottom()); }
);

watch(
  () => {
    const msgs = chatStore.messages;
    if (msgs.length === 0) return "";
    const last = msgs[msgs.length - 1];
    return last.content;
  },
  () => { nextTick(() => scrollToBottom()); }
);

function toolStatusIcon(status: string): string {
  const icons: Record<string, string> = {
    running: "\u25B6",
    success: "\u2713",
    error: "\u2717",
    awaiting_approval: "\u26A0",
  };
  return icons[status] || "\u25CF";
}

// 输入时按内容高度自动增高，最高 200px
function autoResize() {
  nextTick(() => {
    if (inputEl.value) {
      inputEl.value.style.height = "auto";
      inputEl.value.style.height = Math.min(inputEl.value.scrollHeight, 200) + "px";
    }
  });
}

async function handleSend() {
  const text = inputText.value.trim();
  if (!text || agent.isRunning.value) {
    if (agent.isRunning.value) {
      agent.cancelRequest();
    }
    return;
  }
  const images = [...chatStore.selectedImages];
  inputText.value = "";
  chatStore.clearImages();
  if (inputEl.value) {
    inputEl.value.style.height = "auto";
  }
  await agent.sendMessage(text, images.length > 0 ? images : undefined);
  scrollToBottom();
}

function handleCancel() {
  agent.cancelRequest();
}

// 选择图片（最多 5 张），转 dataUrl 加入待发送列表
function handleImageSelect(e: Event) {
  const input = e.target as HTMLInputElement;
  if (!input.files) return;
  for (let i = 0; i < input.files.length && chatStore.selectedImages.length < 5; i++) {
    const file = input.files[i];
    if (!file.type.startsWith("image/")) continue;
    const reader = new FileReader();
    reader.onload = () => {
      const id = crypto.randomUUID();
      chatStore.addImage({
        id,
        file,
        dataUrl: reader.result as string,
      });
    };
    reader.readAsDataURL(file);
  }
  input.value = "";
}

// 粘贴图片直接加入待发送列表
function handlePaste(e: ClipboardEvent) {
  const items = e.clipboardData?.items;
  if (!items) return;
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    if (!item.type.startsWith("image/")) continue;
    e.preventDefault();
    const file = item.getAsFile();
    if (!file) continue;
    const reader = new FileReader();
    reader.onload = () => {
      const id = crypto.randomUUID();
      chatStore.addImage({
        id,
        file,
        dataUrl: reader.result as string,
      });
    };
    reader.readAsDataURL(file);
  }
}

function handleConfirmApprove() {
  const confirm = chatStore.pendingConfirmation;
  if (confirm) {
    agent.confirmResponse(confirm.confirmId, true);
  }
}

function handleConfirmCancel() {
  const confirm = chatStore.pendingConfirmation;
  if (confirm) {
    agent.confirmResponse(confirm.confirmId, false);
  }
}

function handlePlanApprove() {
  agent.planConfirmResponse(true);
}

function handlePlanReject() {
  agent.planConfirmResponse(false);
}

function scrollToBottom() {
  nextTick(() => {
    if (messagesEl.value) {
      messagesEl.value.scrollTop = messagesEl.value.scrollHeight;
    }
  });
}
</script>

<style scoped>
.chat-panel {
  display: flex;
  flex-direction: column;
  height: 100%;
  overflow: hidden;
  transition: all 0.4s cubic-bezier(0.16, 1, 0.3, 1);
}

.chat-panel--centered {
  justify-content: center;
  align-items: center;
  padding: 0 48px;
}

.center-content {
  display: flex;
  flex-direction: column;
  align-items: center;
  margin-bottom: 28px;
  animation: slideUp 0.5s cubic-bezier(0.16, 1, 0.3, 1);
}

.center-brand {
  margin-bottom: 20px;
}

.center-logo {
  width: 56px;
  height: 56px;
  color: var(--accent);
  opacity: 0.85;
}

.center-title {
  font-size: 26px;
  font-weight: 700;
  color: var(--text-primary);
  margin: 0 0 10px;
  letter-spacing: -0.02em;
}

.center-desc {
  font-size: 15px;
  color: var(--text-muted);
  margin: 0;
  line-height: 1.5;
  max-width: 360px;
}

.chat-content-row {
  flex: 1;
  display: flex;
  flex-direction: row;
  overflow: hidden;
}

.messages-container {
  flex: 1;
  overflow-y: auto;
  padding: 16px 24px;
}

.chat-history-panel {
  width: 200px;
  flex-shrink: 0;
  border-left: 1px solid var(--border);
  background: var(--bg-secondary);
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

.chp-header {
  padding: 12px 16px 8px;
  font-size: 11px;
  font-weight: 600;
  color: var(--text-muted);
  text-transform: uppercase;
  letter-spacing: 0.05em;
  flex-shrink: 0;
}

.chp-items {
  flex: 1;
  overflow-y: auto;
  padding: 0 8px 8px;
}

.chp-item {
  display: flex;
  align-items: flex-start;
  gap: 6px;
  padding: 8px;
  border-radius: 6px;
  cursor: pointer;
  transition: background var(--transition);
  margin-bottom: 2px;
}

.chp-item:hover {
  background: var(--bg-hover);
}

.chp-item.active {
  background: var(--accent-bg);
}

.chp-role {
  flex-shrink: 0;
  width: 18px;
  height: 18px;
  border-radius: 4px;
  font-size: 10px;
  font-weight: 700;
  display: flex;
  align-items: center;
  justify-content: center;
  margin-top: 1px;
}

.chp-item .chp-role {
  background: var(--accent);
  color: #fff;
}

.chp-item:nth-child(even) .chp-role {
  background: var(--border);
  color: var(--text-muted);
}

.chp-text {
  font-size: 12px;
  line-height: 1.4;
  color: var(--text-secondary);
  word-break: break-all;
  overflow: hidden;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
}

.empty-state {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  height: 100%;
  color: var(--text-muted);
  padding: 48px 24px;
  text-align: center;
}

.error-banner {
  margin: 8px 16px;
  padding: 8px 12px;
  background: rgba(255, 0, 0, 0.1);
  border: 1px solid rgba(255, 0, 0, 0.3);
  border-radius: 6px;
  color: #ff6b6b;
  font-size: 12px;
  word-break: break-all;
}

.empty-icon {
  font-size: 36px;
  width: 64px;
  height: 64px;
  border-radius: 16px;
  display: flex;
  align-items: center;
  justify-content: center;
  margin-bottom: 20px;
  color: var(--accent);
  background: rgba(var(--accent-rgb), 0.08);
}

.empty-title {
  font-size: 17px;
  font-weight: 600;
  color: var(--text-primary);
  margin-bottom: 6px;
}

.empty-desc {
  font-size: 14px;
  color: var(--text-muted);
  margin: 0;
}

.streaming-indicator {
  padding: 10px 16px;
  color: var(--text-muted);
  font-size: 12px;
  display: flex;
  align-items: center;
  gap: 8px;
}

.streaming-indicator::before {
  content: "";
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: var(--accent);
  animation: pulse 1.2s ease-in-out infinite;
}

.active-tools-area {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  padding: 8px 24px;
  border-top: 1px solid var(--border);
  background: var(--bg-secondary);
  min-height: 36px;
  align-items: center;
}

.active-tool-item {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 4px 10px;
  border-radius: 6px;
  font-size: 12px;
  font-family: var(--font-mono);
  border: 1px solid var(--border);
  background: var(--bg-primary);
  transition: border-color 0.2s ease, background 0.2s ease;
}

.active-tool-item.tool-running {
  border-color: var(--accent);
  background: rgba(99, 102, 241, 0.08);
}

.active-tool-item.tool-success {
  border-color: var(--success);
  background: rgba(74, 222, 128, 0.08);
}

.active-tool-item.tool-error {
  border-color: var(--danger);
  background: rgba(239, 68, 68, 0.08);
}

.active-tool-item.tool-awaiting_approval {
  border-color: #f59e0b;
  background: rgba(245, 158, 11, 0.08);
}

.tool-status-icon {
  font-size: 10px;
  flex-shrink: 0;
}

.tool-running .tool-status-icon { color: var(--accent); }
.tool-success .tool-status-icon { color: var(--success); }
.tool-error .tool-status-icon { color: var(--danger); }
.tool-awaiting_approval .tool-status-icon { color: #f59e0b; }

.tool-name {
  color: var(--text-secondary);
}

.input-area {
  display: flex;
  flex-direction: column;
  padding: 12px 24px 16px;
  border-top: 1px solid var(--border);
  background: var(--bg-primary);
}

.input-area--centered {
  border-top: none;
  padding: 0;
  width: 100%;
  max-width: 680px;
  align-items: center;
}

.input-row {
  display: flex;
  align-items: flex-end;
  gap: 8px;
  width: 100%;
}

.input-row--card {
  background: var(--bg-input);
  border: 1px solid var(--border);
  border-radius: 16px;
  padding: 6px 8px 6px 20px;
  transition: border-color 0.25s ease, box-shadow 0.25s ease;
  box-shadow: 0 2px 12px rgba(0, 0, 0, 0.08);
}

.input-row--card:focus-within {
  border-color: var(--accent);
  box-shadow: 0 0 0 3px rgba(var(--accent-rgb), 0.15), 0 2px 16px rgba(0, 0, 0, 0.12);
}

.message-input {
  flex: 1;
  background: var(--bg-input);
  border: 1px solid var(--border);
  border-radius: var(--radius);
  color: var(--text-primary);
  font-family: var(--font-sans);
  font-size: 14px;
  padding: 10px 14px;
  resize: none;
  outline: none;
  max-height: 200px;
  line-height: 1.5;
  transition: border-color 0.2s ease;
}

.input-row--card .message-input {
  border: none;
  background: transparent;
  padding: 8px 0;
  font-size: 15px;
  border-radius: 0;
}

.message-input--large {
  font-size: 16px;
  padding: 12px 0;
}

.message-input:focus {
  border-color: var(--accent);
}

.input-row--card .message-input:focus {
  border-color: transparent;
}

.message-input::placeholder {
  color: var(--text-muted);
}

.send-button {
  width: 40px;
  height: 40px;
  border-radius: var(--radius);
  border: none;
  background: var(--accent);
  color: var(--bg-tertiary);
  font-size: 18px;
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  transition: background 0.2s ease, transform 0.15s ease, box-shadow 0.2s ease;
  flex-shrink: 0;
}

.send-button--large {
  width: 42px;
  height: 42px;
  border-radius: 12px;
}

.send-button:hover:not(:disabled) {
  background: var(--accent-hover);
  transform: scale(1.05);
  box-shadow: 0 2px 8px rgba(var(--accent-rgb), 0.3);
}

.send-button:active:not(:disabled) {
  transform: scale(0.95);
}

.send-button:disabled {
  opacity: 0.35;
  cursor: not-allowed;
  transform: none;
  box-shadow: none;
}

.send-icon {
  width: 18px;
  height: 18px;
}

.stop-icon {
  font-size: 14px;
}

.error-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 8px 24px;
  background: var(--danger);
  color: var(--bg-tertiary);
  font-size: 13px;
}

.error-dismiss {
  background: none;
  border: none;
  color: inherit;
  cursor: pointer;
  font-size: 14px;
  font-weight: 700;
  padding: 2px 8px;
}

.image-preview-area {
  display: flex;
  gap: 8px;
  padding: 0 24px 8px;
  flex-wrap: wrap;
}

.image-thumb {
  position: relative;
  width: 64px;
  height: 64px;
  border-radius: 6px;
  overflow: hidden;
  border: 1px solid var(--border);
}

.image-thumb img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.image-remove-btn {
  position: absolute;
  top: 2px;
  right: 2px;
  width: 18px;
  height: 18px;
  border-radius: 50%;
  border: none;
  background: rgba(0, 0, 0, 0.6);
  color: #fff;
  font-size: 11px;
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 0;
  line-height: 1;
}

.input-toolbar {
  display: flex;
  align-items: center;
  padding: 0 24px 8px;
}

.input-toolbar--centered {
  justify-content: center;
  width: 100%;
  max-width: 680px;
}

.upload-btn {
  cursor: pointer;
  font-size: 18px;
  opacity: 0.6;
  transition: opacity var(--transition);
}

.upload-btn:hover {
  opacity: 1;
}

@keyframes slideUp {
  from { opacity: 0; transform: translateY(12px); }
  to { opacity: 1; transform: translateY(0); }
}

.inline-confirm-bar {
  display: flex;
  align-items: center;
  gap: 10px;
  margin: 0;
  padding: 10px 14px;
  background: var(--bg-secondary);
  border: 2px solid var(--warning);
  border-radius: var(--radius);
  animation: slideUp 0.2s ease;
  box-shadow: 0 -2px 12px rgba(0, 0, 0, 0.3);
  flex-shrink: 0;
}

.inline-confirm-bar.plan-confirm {
  border-color: var(--accent);
  background: rgba(99, 102, 241, 0.08);
}

.icb-icon {
  flex-shrink: 0;
  width: 24px;
  height: 24px;
  border-radius: 4px;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 13px;
  font-weight: 700;
}

.icb-icon.risk-safe { color: var(--success); background: rgba(74, 222, 128, 0.12); }
.icb-icon.risk-moderate { color: #f59e0b; background: rgba(245, 158, 11, 0.12); }
.icb-icon.risk-dangerous { color: var(--danger); background: rgba(239, 68, 68, 0.12); }

.icb-body {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.icb-tool {
  font-family: var(--font-mono);
  font-size: 11px;
  color: var(--accent);
  font-weight: 600;
}

.icb-msg {
  font-size: 12px;
  color: var(--text-secondary);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.icb-actions {
  flex-shrink: 0;
  display: flex;
  gap: 6px;
}

.icb-deny,
.icb-approve {
  padding: 5px 12px;
  border-radius: var(--radius);
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
  border: 1px solid transparent;
  transition: background var(--transition), border-color var(--transition);
}

.icb-deny {
  background: var(--bg-input);
  color: var(--text-secondary);
  border-color: var(--border);
}

.icb-deny:hover { background: var(--border); }

.icb-approve {
  background: var(--accent);
  color: var(--bg-tertiary);
}

.icb-approve:hover { background: var(--accent-hover); }
</style>