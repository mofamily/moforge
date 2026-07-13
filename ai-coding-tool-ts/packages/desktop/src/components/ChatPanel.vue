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
        <span v-if="agent.isRunning.value" class="stop-icon">■</span>
        <span v-else>→</span>
      </button>
    </div>
    <div v-if="agent.error.value" class="error-bar">
      <span>{{ agent.error.value }}</span>
      <button class="error-dismiss" @click="agent.clearError()">X</button>
    </div>
  </div>
</template>

<script setup lang="ts">
/**
 * ChatPanel — 主聊天区（消息列表 + 输入区 + 错误条）。
 *
 * 组件职责：承载消息滚动列表与多行输入框，把用户输入交给 useAgent.sendMessage 发起对话，
 * 并在 streaming 期间把发送按钮变为「停止」（调用 agent.cancelRequest 中断）。
 * 通过 defineExpose 暴露 approveConfirmation / cancelConfirmation，供 App 的 ConfirmDialog 调用。
 *
 * 复杂逻辑：发送与中断共用同一按钮——未运行时发送，运行中点击则取消（见 handleSend）。
 */
import { ref, nextTick, onMounted, computed } from "vue";
import MessageBubble from "./MessageBubble.vue";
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
  // 同一按钮兼具「发送」与「中断」职责：运行中点击则取消当前 Agent 请求。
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

function scrollToBottom() {
  nextTick(() => {
    if (messagesEl.value) {
      messagesEl.value.scrollTop = messagesEl.value.scrollHeight;
    }
  });
}

function approveConfirmation() {
  agent.confirmResponse(true);
}

function cancelConfirmation() {
  agent.confirmResponse(false);
}

defineExpose({ approveConfirmation, cancelConfirmation });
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
