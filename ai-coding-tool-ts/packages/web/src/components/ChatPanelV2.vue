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
      <div class="chat-toolbar">
        <div class="ct-left">
          <span class="ct-title">对话</span>
          <!-- P2-7 顶部模型切换：复用受控 ModelSelector，选择即 emit select-model -->
          <ModelSelector
            :model-id="modelId || ''"
            :models="modelOptions || []"
            @select="$emit('select-model', $event)"
          />
          <!-- P2-7 上下文用量：点击展开 token 拆解（数据由 context_hint/context_usage 事件累积） -->
          <button class="ct-usage" :class="{ active: showUsage }" @click="showUsage = !showUsage" title="上下文用量">
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
              <path d="M3 12h4l3 8 4-16 3 8h4" />
            </svg>
            <span v-if="agent.contextUsage.value.totalTokens > 0">
              ~{{ Math.round(agent.contextUsage.value.totalTokens / 100) / 10 }}k tok
            </span>
            <span v-else>{{ agent.contextUsage.value.retrievedTurns || 0 }} 轮引用</span>
          </button>
          <div v-if="showUsage" class="usage-popover">
            <div class="up-row"><span>历史对话</span><b>{{ agent.contextUsage.value.historyTokens || 0 }}</b></div>
            <div class="up-row"><span>检索召回</span><b>{{ agent.contextUsage.value.retrievedTokens || 0 }}</b></div>
            <div class="up-row"><span>系统/固定</span><b>{{ agent.contextUsage.value.contextTokens || 0 }}</b></div>
            <div class="up-row up-total"><span>单轮合计</span><b>{{ agent.contextUsage.value.totalTokens || 0 }}</b></div>
            <div class="up-topics" v-if="agent.contextUsage.value.topics.length">
              话题：{{ agent.contextUsage.value.topics.join("、") }}
            </div>
          </div>
        </div>
        <button class="ct-history-toggle" @click="historyCollapsed = !historyCollapsed">
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
            <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
          </svg>
          {{ historyCollapsed ? "聊天记录 ›" : "‹ 收起记录" }}
        </button>
      </div>

      <!-- #113 断线自动重连提示条 -->
      <div v-if="agent.reconnecting.value" class="reconnect-banner">
        <span class="rb-dot" />
        连接已断开，正在尝试自动重连（第 {{ agent.reconnectingAttempt.value }} 次）…
      </div>

      <div class="chat-main">
        <div class="messages-container" ref="messagesRef">
          <div class="messages-inner">
            <div v-for="msg in messages" :key="msg.id" :id="'msg-' + msg.id" class="msg-anchor">
              <MessageBubbleV2
                :msg="msg"
                :active-tool-calls="activeToolCalls"
              />
            </div>
            <div v-if="isStreaming && lastStreaming" class="streaming-hint">
              <span class="streaming-dot" />
              正在生成...
            </div>
          </div>
        </div>

        <ChatHistoryPanel
          v-if="!historyCollapsed"
          :messages="messages"
          @toggle="historyCollapsed = true"
          @jump="scrollToMessage"
        />
      </div>

      <div class="input-area" :class="{ 'is-streaming': isStreaming }">
        <!-- P2-6 高危操作确认：内嵌卡片置于输入区上方（非弹窗遮罩），便于回看历史执行步骤 -->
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

        <!-- P2-6 Agent 执行状态：计时器 + 取消（仅作用于当前对话轮次） -->
        <div v-if="isStreaming" class="agent-status-bar">
          <span class="asb-dot" />
          <span class="asb-timer">{{ elapsedText }}</span>
          <span class="asb-label">执行中</span>
          <button class="asb-cancel" @click="handleStop" title="取消当前对话（仅终止本轮，可立即继续输入）">
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round">
              <rect x="6" y="6" width="12" height="12" rx="2" />
            </svg>
            取消
          </button>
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
      </div>
    </template>
  </div>
</template>

<script setup lang="ts">
/**
 * ChatPanelV2 —— V2 版对话主面板组件。
 * 职责：根据消息列表是否为空，在「欢迎页（模式切换 + 快捷操作）」与「对话区」两种布局间切换。
 * 对话区（P2-3）由顶部工具栏 + 主对话流（左）+ 聊天记录面板（右，可收起）横向组成；
 * 输入区（P2-6）在 Agent 执行中显示光晕/计时/取消，并将高危确认以输入区上方内嵌卡片呈现。
 *
 * 关键 props：messages / isStreaming / activeToolCalls / modelId / modelOptions /
 *   workspacePath / modes / currentMode / quickActions。
 * 关键 emits：send / stop / update:mode / quickAction / pickWorkspace。
 */
import { ref, watch, nextTick, computed } from "vue";
import MessageBubbleV2 from "./MessageBubbleV2.vue";
import TaskInputCard from "./TaskInputCard.vue";
import ChatHistoryPanel from "./ChatHistoryPanel.vue";
import ModelSelector from "./ModelSelector.vue";
import type { ChatMessage } from "../stores/chat";
import { useChatStore } from "../stores/chat";
import { useAgent } from "../composables/useAgent";
import type { ActiveToolCall } from "../types";

/** 单个运行模式（如「默认 / 计划模式」）。 */
interface ModeOption { id: string; label: string; }
/** 欢迎页快捷操作项。 */
interface QuickAction { id: string; label: string; }
/** 模型下拉选项。 */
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
  "select-model": [id: string];
}>();

const messagesRef = ref<HTMLDivElement>();
const inputCardRef = ref();

const chatStore = useChatStore();
const agent = useAgent();

/** 聊天记录面板是否收起（P2-3：默认展开）。 */
const historyCollapsed = ref(false);
/** 上下文用量弹层是否展开（P2-7）。 */
const showUsage = ref(false);

/** 取最后一条消息是否已标记为流式生成中，用于决定是否显示「正在生成」提示。 */
const lastStreaming = computed(() => {
  const last = props.messages[props.messages.length - 1];
  return last?.streaming ?? false;
});

/** P2-6 计时器文本：useAgent.elapsed 以 0.1s 为单位，换算为 MM:SS。 */
const elapsedText = computed(() => {
  const totalSec = Math.floor(agent.elapsed.value / 10);
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
});

// 消息条数变化时，等 DOM 更新后再滚动到底部，保证新消息始终可见。
watch(() => props.messages.length, () => nextTick(scrollToBottom));

function scrollToBottom() {
  if (messagesRef.value) {
    messagesRef.value.scrollTop = messagesRef.value.scrollHeight;
  }
}

/** P2-3 锚点跳转：滚动主对话流定位到指定消息。 */
function scrollToMessage(id: string) {
  const el = document.getElementById("msg-" + id);
  if (el) el.scrollIntoView({ behavior: "smooth", block: "center" });
}

/** 用户同意工具调用：把 chatStore 中的待确认项转化为 confirmResponse(true)。 */
function handleConfirmApprove() {
  const confirm = chatStore.pendingConfirmation;
  if (confirm) {
    agent.confirmResponse(confirm.confirmId, true);
  }
}

/** 用户拒绝工具调用：同上，但传 false。 */
function handleConfirmCancel() {
  const confirm = chatStore.pendingConfirmation;
  if (confirm) {
    agent.confirmResponse(confirm.confirmId, false);
  }
}

/** P2-6 取消当前对话轮次：终止本轮 AgentLoop，并联动撤销待确认请求。 */
function handleStop() {
  agent.cancelRequest();
  chatStore.setPendingConfirmation(null);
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

/* ——— 对话区顶栏（P2-3 聊天记录切换入口；P2-7 模型切换/用量将并入此处） ——— */
.chat-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 6px 14px;
  border-bottom: 1px solid var(--border);
  flex-shrink: 0;
  background: var(--bg-secondary);
}

.ct-title {
  font-size: 12px;
  font-weight: 600;
  color: var(--text-muted);
}

.ct-history-toggle {
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 4px 10px;
  border: 1px solid var(--border);
  border-radius: 6px;
  background: transparent;
  color: var(--text-muted);
  font-size: 12px;
  cursor: pointer;
  transition: all 0.15s;
}

.ct-history-toggle:hover {
  border-color: var(--accent);
  color: var(--text-primary);
}

/* ——— P2-7 顶栏左侧：模型切换 + 上下文用量 ——— */
.ct-left {
  display: flex;
  align-items: center;
  gap: 8px;
  position: relative;
}

.ct-usage {
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 4px 9px;
  border: 1px solid var(--border);
  border-radius: 6px;
  background: transparent;
  color: var(--text-muted);
  font-size: 11px;
  cursor: pointer;
  transition: all 0.15s;
  font-family: "JetBrains Mono", monospace;
}

.ct-usage:hover,
.ct-usage.active {
  border-color: var(--accent);
  color: var(--text-primary);
}

.usage-popover {
  position: absolute;
  top: calc(100% + 6px);
  left: 0;
  z-index: 30;
  min-width: 200px;
  padding: 10px 12px;
  background: var(--bg-secondary);
  border: 1px solid var(--border);
  border-radius: 8px;
  box-shadow: 0 8px 24px -8px rgba(0, 0, 0, 0.5);
}

.up-row {
  display: flex;
  justify-content: space-between;
  font-size: 12px;
  color: var(--text-muted);
  padding: 3px 0;
}

.up-row b {
  color: var(--text-primary);
  font-family: "JetBrains Mono", monospace;
}

.up-total {
  border-top: 1px solid var(--border);
  margin-top: 2px;
  padding-top: 6px;
  color: var(--text-primary);
}

.up-total b {
  color: var(--accent);
}

.up-topics {
  margin-top: 6px;
  font-size: 11px;
  color: var(--text-muted);
  line-height: 1.4;
}

/* ——— #113 断线自动重连提示条 ——— */
.reconnect-banner {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 7px 14px;
  font-size: 12px;
  color: #f9e2af;
  background: rgba(249, 226, 175, 0.08);
  border-bottom: 1px solid var(--border);
  flex-shrink: 0;
}

.rb-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: #f9e2af;
  animation: pulse 1.2s infinite;
}

/* ——— 对话区主区：主对话流（左）+ 聊天记录面板（右，可收起） ——— */
.chat-main {
  flex: 1;
  display: flex;
  overflow: hidden;
  min-width: 0;
}

.messages-container {
  flex: 1;
  min-width: 0;
  overflow-y: auto;
  display: flex;
  justify-content: center;
}

.messages-inner {
  width: 100%;
  max-width: 800px;
  padding: 16px 0;
}

.msg-anchor {
  scroll-margin: 80px;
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

/* ——— 输入区（P2-6 Agent 执行状态） ——— */
.input-area {
  position: relative;
  flex-shrink: 0;
  border-top: 1px solid var(--border);
  padding-top: 10px;
  transition: box-shadow 0.3s;
}

/* 执行中：输入框上方柔和光晕 + 顶部扫光条（限制动画时长，支持 reduced-motion） */
.input-area.is-streaming {
  box-shadow: 0 -2px 18px -4px var(--accent);
}

.input-area.is-streaming::before {
  content: "";
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  height: 2px;
  background: linear-gradient(90deg, transparent, var(--accent), transparent);
  background-size: 50% 100%;
  animation: scan 1.5s linear infinite;
}

.agent-status-bar {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 0 22px 8px;
  font-size: 12px;
  color: var(--text-muted);
}

.asb-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: var(--accent);
  animation: pulse 1.2s infinite;
}

.asb-timer {
  font-family: "JetBrains Mono", monospace;
  color: var(--text-primary);
  font-weight: 600;
}

.asb-label {
  color: var(--text-muted);
}

.asb-cancel {
  margin-left: auto;
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 4px 12px;
  border: 1px solid var(--border);
  border-radius: 6px;
  background: transparent;
  color: var(--text-secondary);
  font-size: 12px;
  cursor: pointer;
  transition: all 0.15s;
}

.asb-cancel:hover {
  border-color: #f38ba8;
  color: #f38ba8;
}

/* ——— 内嵌高危确认卡片（P2-6，置于输入区上方，非弹窗遮罩） ——— */
.inline-confirm-bar {
  display: flex;
  align-items: center;
  gap: 10px;
  margin: 0 20px 10px;
  padding: 10px 12px;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--bg-input);
}

.icb-icon {
  flex-shrink: 0;
  width: 22px;
  height: 22px;
  border-radius: 50%;
  display: flex;
  align-items: center;
  justify-content: center;
  font-weight: 800;
  color: #1e1e2e;
  background: #f9e2af;
}

.icb-icon.risk-dangerous { background: #f38ba8; }
.icb-icon.risk-risky { background: #fab387; }
.icb-icon.risk-safe { background: #a6e3a1; }

.icb-body {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.icb-tool {
  font-size: 12px;
  font-weight: 700;
  color: var(--text-primary);
}

.icb-msg {
  font-size: 12px;
  color: var(--text-muted);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.icb-actions {
  display: flex;
  gap: 6px;
  flex-shrink: 0;
}

.icb-deny,
.icb-approve {
  padding: 5px 14px;
  border-radius: 6px;
  border: 1px solid var(--border);
  font-size: 12px;
  cursor: pointer;
  transition: all 0.15s;
}

.icb-deny {
  background: transparent;
  color: var(--text-secondary);
}

.icb-deny:hover {
  border-color: #f38ba8;
  color: #f38ba8;
}

.icb-approve {
  background: var(--accent);
  border-color: var(--accent);
  color: #1e1e2e;
  font-weight: 600;
}

.icb-approve:hover {
  opacity: 0.88;
}

@keyframes float {
  0%, 100% { transform: translateY(0); }
  50% { transform: translateY(-6px); }
}

@keyframes pulse {
  0%, 100% { opacity: 1; }
  50% { opacity: 0.3; }
}

@keyframes scan {
  0% { background-position: -50% 0; }
  100% { background-position: 150% 0; }
}

@media (prefers-reduced-motion: reduce) {
  .welcome-logo,
  .streaming-dot,
  .asb-dot,
  .input-area.is-streaming::before {
    animation: none !important;
  }
}
</style>
