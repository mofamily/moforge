<template>
  <div class="chat-panel-v2">
    <template v-if="messages.length === 0">
      <div class="welcome-page">
        <div class="welcome-hero">
          <div class="welcome-logo">
            <svg width="56" height="56" viewBox="0 0 64 64" fill="none">
              <circle cx="32" cy="32" r="30" fill="var(--accent)" opacity="0.12" />
              <circle cx="32" cy="32" r="22" fill="var(--accent)" opacity="0.2" />
              <rect x="16" y="20" width="32" height="28" rx="5" fill="var(--accent)" />
              <circle cx="44" cy="28" r="5" fill="#1e1e2e" />
              <circle cx="44" cy="39" r="5" fill="#1e1e2e" />
              <rect x="20" y="26" width="16" height="4" rx="2" fill="#1e1e2e" opacity="0.3" />
              <rect x="20" y="34" width="10" height="4" rx="2" fill="#1e1e2e" opacity="0.3" />
            </svg>
          </div>
          <h1 class="welcome-title">任务驱动，搞定一切</h1>
          <p class="welcome-subtitle">本地运行 · 自主规划 · 安全可控的 AI 工作搭子</p>

          <div class="mode-switcher" v-if="modes.length">
            <button v-for="m in modes" :key="m.id" :class="{ active: currentMode === m.id }" @click="$emit('update:mode', m.id)">{{ m.label }}</button>
          </div>

          <div class="quick-actions" v-if="quickActions.length">
            <button v-for="a in quickActions" :key="a.id" class="quick-chip" @click="$emit('quickAction', a.id)">{{ a.label }}</button>
          </div>
        </div>

        <div class="input-section">
          <TaskInputCard
            ref="inputCardRef"
            :model-id="modelId"
            :models="modelOptions"
            :workspace-path="workspacePath"
            :running="isStreaming"
            @send="(c: string) => $emit('send', c)"
            @stop="$emit('stop')"
            @pick-workspace="$emit('pickWorkspace')"
          />
        </div>
      </div>
    </template>

    <template v-else>
      <div class="messages-container" ref="messagesRef">
        <div class="messages-inner">
          <MessageBubbleV2
            v-for="msg in messages"
            :key="msg.id"
            :msg="msg"
            :active-tool-calls="activeToolCalls"
          />
          <div v-if="isStreaming && lastStreaming" class="streaming-hint">
            <span class="streaming-dot" />
            正在生成...
          </div>
        </div>
      </div>

      <div class="input-wrapper">
        <TaskInputCard
          ref="inputCardRef"
          :model-id="modelId"
          :models="modelOptions"
          :workspace-path="workspacePath"
          :running="isStreaming"
          @send="(c: string) => $emit('send', c)"
          @stop="$emit('stop')"
          @pick-workspace="$emit('pickWorkspace')"
        />
      </div>
    </template>

    <ConfirmDialog
      @approve="handleConfirmApprove"
      @cancel="handleConfirmCancel"
    />
  </div>
</template>

<script setup lang="ts">
import { ref, watch, nextTick, computed } from "vue";
import MessageBubbleV2 from "./MessageBubbleV2.vue";
import TaskInputCard from "./TaskInputCard.vue";
import ConfirmDialog from "./ConfirmDialog.vue";
import type { ChatMessage } from "../stores/chat";
import { useChatStore } from "../stores/chat";
import { useAgent } from "../composables/useAgent";
import type { ActiveToolCall } from "../types";

interface ModeOption { id: string; label: string; }
interface QuickAction { id: string; label: string; }
interface ModelOption { id: string; name: string; }

const props = defineProps<{
  messages: ChatMessage[];
  isStreaming?: boolean;
  activeToolCalls?: ActiveToolCall[];
  modelId?: string;
  modelOptions?: ModelOption[];
  workspacePath?: string;
  modes?: ModeOption[];
  currentMode?: string;
  quickActions?: QuickAction[];
}>();

defineEmits<{
  send: [content: string];
  stop: [];
  "update:mode": [mode: string];
  quickAction: [id: string];
  pickWorkspace: [];
}>();

const messagesRef = ref<HTMLDivElement>();
const inputCardRef = ref();

const chatStore = useChatStore();
const agent = useAgent();

const lastStreaming = computed(() => {
  const last = props.messages[props.messages.length - 1];
  return last?.streaming ?? false;
});

watch(() => props.messages.length, () => nextTick(scrollToBottom));

function scrollToBottom() {
  if (messagesRef.value) {
    messagesRef.value.scrollTop = messagesRef.value.scrollHeight;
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

defineExpose({ focus: () => inputCardRef.value?.focus() });
</script>

<style scoped>
.chat-panel-v2 {
  flex: 1;
  display: flex;
  flex-direction: column;
  height: 100%;
  overflow: hidden;
  background: var(--bg-primary);
}

.welcome-page {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  padding: 48px 24px;
  overflow-y: auto;
  gap: 40px;
}

.welcome-hero {
  display: flex;
  flex-direction: column;
  align-items: center;
  text-align: center;
}

.welcome-logo {
  margin-bottom: 20px;
  animation: float 3s ease-in-out infinite;
}

.welcome-title {
  font-size: 26px;
  font-weight: 700;
  color: var(--text-primary);
  margin-bottom: 6px;
  letter-spacing: -0.3px;
}

.welcome-subtitle {
  font-size: 14px;
  color: var(--text-muted);
  margin-bottom: 24px;
}

.mode-switcher {
  display: inline-flex;
  gap: 0;
  background: var(--bg-input);
  border-radius: var(--radius-pill);
  padding: 3px;
  margin-bottom: 20px;
}

.mode-switcher button {
  padding: 6px 20px;
  border: none;
  border-radius: var(--radius-pill);
  background: transparent;
  color: var(--text-muted);
  font-size: 13px;
  cursor: pointer;
  transition: all 0.2s;
}

.mode-switcher button.active {
  background: var(--accent);
  color: #1e1e2e;
  font-weight: 600;
}

.mode-switcher button:hover:not(.active) {
  color: var(--text-primary);
}

.quick-actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 8px;
  max-width: 420px;
}

.quick-chip {
  padding: 5px 14px;
  border-radius: var(--radius-pill);
  border: 1px solid var(--border);
  background: transparent;
  color: var(--text-muted);
  font-size: 12px;
  cursor: pointer;
  transition: all 0.15s;
}

.quick-chip:hover {
  border-color: var(--accent);
  color: var(--accent);
}

.input-section {
  width: 100%;
  max-width: 680px;
  display: flex;
  justify-content: center;
}

.messages-container {
  flex: 1;
  overflow-y: auto;
  display: flex;
  justify-content: center;
}

.messages-inner {
  width: 100%;
  max-width: 800px;
  padding: 16px 0;
}

.input-wrapper {
  display: flex;
  justify-content: center;
  padding: 0 20px 20px;
  flex-shrink: 0;
}

.streaming-hint {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 0;
  font-size: 13px;
  color: var(--text-muted);
}

.streaming-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: var(--accent);
  animation: pulse 1.5s infinite;
}

@keyframes float {
  0%, 100% { transform: translateY(0); }
  50% { transform: translateY(-6px); }
}

@keyframes pulse {
  0%, 100% { opacity: 1; }
  50% { opacity: 0.3; }
}
</style>
