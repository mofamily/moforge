<template>
  <div class="chat-panel">
    <div class="messages-container" ref="messagesEl">
      <div v-if="chatStore.messages.length === 0" class="empty-state">
        <div class="empty-icon">+</div>
        <p class="empty-title">开始新的对话</p>
        <p class="empty-desc">输入你的编程需求，AI 助手将帮你完成代码操作</p>
      </div>
      <MessageBubble
        v-for="msg in chatStore.messages"
        :key="msg.id"
        :message="msg"
      />
      <div v-if="chatStore.isStreaming && chatStore.currentStreamContent" class="streaming-indicator">
        正在生成...
      </div>
    </div>

    <div v-if="chatStore.activeToolCalls.length > 0" class="active-tools-area">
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

    <div class="input-area">
      <textarea
        ref="inputEl"
        v-model="inputText"
        class="message-input"
        :placeholder="inputPlaceholder"
        :disabled="agent.isRunning.value"
        rows="1"
        @keydown.enter.exact.prevent="handleSend"
        @keydown.enter.shift.exact="inputText += '\n'"
        @input="autoResize"
      ></textarea>
      <button
        class="send-button"
        :disabled="!inputText.trim() || agent.isRunning.value"
        @click="handleSend"
        :title="agent.isRunning.value ? '正在运行中' : '发送消息'"
      >
        <span v-if="agent.isRunning.value" class="stop-icon">&#9632;</span>
        <span v-else>&#8594;</span>
      </button>
    </div>
    <div v-if="agent.error.value" class="error-bar">
      <span>{{ agent.error.value }}</span>
      <button class="error-dismiss" @click="agent.clearError()">X</button>
    </div>

    <ConfirmDialog
      @approve="handleConfirmApprove"
      @cancel="handleConfirmCancel"
    />
  </div>
</template>

<script setup lang="ts">
import { ref, nextTick, onMounted, onUnmounted, computed, watch } from "vue";
import MessageBubble from "./MessageBubble.vue";
import ConfirmDialog from "./ConfirmDialog.vue";
import { useChatStore } from "../stores/chat";
import { useAgent } from "../composables/useAgent";
import { useSettingsStore } from "../stores/settings";

const chatStore = useChatStore();
const agent = useAgent();
const settingsStore = useSettingsStore();

const inputText = ref("");
const inputEl = ref<HTMLTextAreaElement>();
const messagesEl = ref<HTMLElement>();

const inputPlaceholder = computed(() => {
  const provider = settingsStore.activeProvider;
  if (!provider) return "请先在设置中配置模型...";
  return `向 ${provider.name} (${provider.model}) 提问...`;
});

onMounted(() => {
  agent.initialize();
});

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
  inputText.value = "";
  if (inputEl.value) {
    inputEl.value.style.height = "auto";
  }
  await agent.sendMessage(text);
  scrollToBottom();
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
}

.messages-container {
  flex: 1;
  overflow-y: auto;
  padding: 16px 24px;
}

.empty-state {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  height: 100%;
  color: var(--text-muted);
}

.empty-icon {
  font-size: 48px;
  width: 80px;
  height: 80px;
  border: 2px dashed var(--border);
  border-radius: 50%;
  display: flex;
  align-items: center;
  justify-content: center;
  margin-bottom: 16px;
  color: var(--text-muted);
}

.empty-title {
  font-size: 18px;
  font-weight: 600;
  margin-bottom: 8px;
}

.empty-desc {
  font-size: 14px;
}

.streaming-indicator {
  padding: 8px 16px;
  color: var(--text-muted);
  font-size: 12px;
  font-style: italic;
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
  border-radius: 4px;
  font-size: 12px;
  font-family: var(--font-mono);
  border: 1px solid var(--border);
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
  align-items: flex-end;
  padding: 12px 24px 16px;
  border-top: 1px solid var(--border);
  background: var(--bg-primary);
  gap: 8px;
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
}

.message-input:focus {
  border-color: var(--accent);
}

.message-input::placeholder {
  color: var(--text-muted);
}

.send-button {
  width: 40px;
  height: 40px;
  border-radius: var(--radius);
  border: 1px solid var(--accent);
  background: var(--accent);
  color: var(--bg-tertiary);
  font-size: 18px;
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  transition: background var(--transition);
  flex-shrink: 0;
}

.send-button:hover:not(:disabled) {
  background: var(--accent-hover);
}

.send-button:disabled {
  opacity: 0.4;
  cursor: not-allowed;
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
</style>