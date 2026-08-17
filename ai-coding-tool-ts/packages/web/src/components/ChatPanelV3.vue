<template>
  <div class="chat-panel-v3">
    <div class="cp-header">
      <div class="cp-title">
        <el-icon><ChatDotRound /></el-icon>
        <span>{{ sessionStore.activeSessionId ? currentSessionName : "新对话" }}</span>
        <!-- 问题7：状态徽章 — 移除重复的 WorkspaceIndicator（输入卡 toolbar 已显示 workspace 路径） -->
      </div>
      <div class="cp-actions">
        <el-button text size="small" :icon="Clock" :type="historyOpen ? 'primary' : 'default'" @click="historyOpen = !historyOpen">
          聊天记录
        </el-button>
        <el-button text size="small" :icon="Download" @click="exportOpen = true">导出</el-button>
      </div>
    </div>

    <div class="cp-body">
      <div class="cp-messages" ref="scrollRef" @scroll="onScroll" @keydown="onKeydown" tabindex="0">
        <!-- 问题6：浮动进度条（仅运行时出现）— 不挤占消息流，位置贴右下，不打断翻看历史 -->
        <transition name="cp-fade">
          <div v-if="agent.isRunning.value" class="cp-running-hint" :title="agent.error?.value || 'Agent 正在执行任务'">
            <el-icon class="is-loading"><Loading /></el-icon>
            <span>{{ agent.error?.value ? '执行出错' : 'Agent 正在执行…' }}</span>
          </div>
        </transition>

        <div v-if="!chatStore.messages.length && !agent.isRunning.value" class="cp-empty">
          <el-icon :size="40"><ChatDotRound /></el-icon>
          <p>开始与 WorkBuddy 对话吧</p>
          <span>输入需求，Agent 会自动规划任务、调用工具并完成编码。</span>
        </div>

        <!-- §4.1 重构：有任务时，承载 STEP/SUMMARY 标记的"脏"assistant 气泡由下方 TaskCard + 最终总结气泡替代，
             不再拍平在对话末尾（这正是之前"步骤在最后 / 输出不对齐 / 授权位置错"的根因）。 -->
        <div
          v-for="m in visibleMessages"
          :key="m.id"
          :data-mid="m.id"
          class="cp-msg"
          :class="m.role"
        >
          <template v-if="m.role === 'user' || m.role === 'assistant'">
            <div class="cp-msg-main">
              <MessageBubbleV2 :msg="m" :active-tool-calls="activeToolCalls" />
              <MessageActionMenu
                v-if="m.role === 'assistant'"
                class="cp-msg-action"
                :msg="m"
                @regenerate="onRegenerate"
                @copy="() => {}"
              />
            </div>
          </template>

          <template v-else-if="m.role === 'tool'">
            <div class="cp-tool-msg">
              <span class="cp-tool-label">工具</span>
              <pre><code>{{ m.content }}</code></pre>
            </div>
          </template>

          <template v-else>
            <div class="cp-system-msg">{{ m.content }}</div>
          </template>
        </div>

        <!-- §4.1 主对话流任务卡：思考 → 步骤 → 子任务 → 行内命令 + Response → 行内授权（取代末尾拍平）。
             步骤内的命令/输出由 TaskStepNode→ToolCallGroup→ToolCommandRow 按 stepId 对齐展示。 -->
        <TaskCard v-if="hasActiveTask" />

        <!-- 最终总结气泡（§4.1：任务卡结束后出现）：优先 taskStore.summary.overview，回退 SUMMARY 标记尾部文本。 -->
        <MessageBubbleV2
          v-if="finalSummary"
          :msg="syntheticSummaryMsg"
          :active-tool-calls="[]"
          class="cp-msg assistant"
        />

        <!-- 问题3/§4.3 + §4.6：HITL 中断卡置于任务流最底部（不再飘在步骤之前），由 tool_start 的 toolCallId 锚定。 -->
        <InterruptCard
          v-if="taskStore.pendingInterrupt"
          :interrupt="taskStore.pendingInterrupt"
          class="cp-interrupt-inline"
        />

        <!-- 问题13/§4.13：浮动跳顶/跳底按钮（仅需要时出现，smooth scroll） -->
        <transition name="cp-fade">
          <div v-if="showJumpTop" class="cp-jump-btn cp-jump-top" @click="jumpToTop" title="跳到顶部 (Ctrl+Home)">
            <el-icon><Top /></el-icon>
          </div>
        </transition>
        <transition name="cp-fade">
          <div v-if="showJumpBottom" class="cp-jump-btn cp-jump-bottom" @click="jumpToBottom" title="跳到底部 (Ctrl+End)">
            <el-icon><Bottom /></el-icon>
          </div>
        </transition>
      </div>

      <ChatHistoryPanel
        v-if="historyOpen"
        :messages="chatStore.messages"
        :role-filter="['user', 'assistant']"
        @toggle="historyOpen = false"
        @jump="scrollToMessage"
      />
    </div>

    <div class="cp-input">
      <TaskInputCard
        :model-id="settingsStore.settings.activeProvider"
        :models="modelOptions"
        :workspace-path="projectStore.rootPath"
        workspace-readonly
        :running="agent.isRunning.value"
        placeholder="描述你的需求，Enter 发送，Shift+Enter 换行"
        @send="(c: string, imgs?: { dataUrl: string }[]) => onSend(c, imgs)"
        @stop="agent.cancelRequest()"
        @update:model-id="(v: string) => settingsStore.setActiveProvider(v)"
        @pick-workspace="workspacePickerVisible = true"
        @attach="onStub('附件')"
        @reference="onStub('引用')"
        @skill="onStub('技能')"
      />
    </div>

    <ConfirmDialog @approve="onApprove" @cancel="onCancel" />
    <WorkspacePicker
      :visible="workspacePickerVisible"
      :default-path="projectStore.defaultWorkspace || projectStore.rootPath"
      @close="workspacePickerVisible = false"
      @confirm="(p: string) => onPickWorkspace(p)"
      @use-default="onUseDefaultWorkspace"
    />
    <ExportDialog :visible="exportOpen" :messages="chatStore.messages" @close="exportOpen = false" />
  </div>
</template>

<script setup lang="ts">
import { ref, computed, watch, nextTick, onMounted } from "vue";
import { ElMessage } from "element-plus";
import { ChatDotRound, Clock, Download, Loading, Top, Bottom } from "@element-plus/icons-vue";
import MessageBubbleV2 from "./MessageBubbleV2.vue";
import MessageActionMenu from "./MessageActionMenu.vue";
import ChatHistoryPanel from "./ChatHistoryPanel.vue";
import TaskInputCard from "./TaskInputCard.vue";
import ConfirmDialog from "./ConfirmDialog.vue";
import WorkspacePicker from "./WorkspacePicker.vue";
import ExportDialog from "./ExportDialog.vue";
import InterruptCard from "./InterruptCard.vue";
import TaskCard from "./TaskCard.vue";
import { useChatStore } from "../stores/chat";
import { useSettingsStore } from "../stores/settings";
import { useProjectStore } from "../stores/project";
import { useSessionStore } from "../stores/session";
import { useTaskStore } from "../stores/task";
import { useAgent } from "../composables/useAgent";
import type { ChatMessage } from "../types/chat";

/**
 * ChatPanelV3 —— V3 中部对话区（结合 V1 富交互 + V2 输入卡）。
 * 渲染消息流（复用 MessageBubbleV2），助手消息悬停出现操作菜单（重新生成/复制）；
 * 右侧可内嵌聊天记录面板（ChatHistoryPanel，支持跳转定位）；
 * 底部复用 TaskInputCard 输入卡；危险工具确认复用 ConfirmDialog；
 * 工作区选择复用 WorkspacePicker，导出复用 ExportDialog。
 */
const chatStore = useChatStore();
const settingsStore = useSettingsStore();
const projectStore = useProjectStore();
const sessionStore = useSessionStore();
const taskStore = useTaskStore();
const agent = useAgent();

const scrollRef = ref<HTMLElement>();
const historyOpen = ref(false);
const workspacePickerVisible = ref(false);
const exportOpen = ref(false);

// 问题13/§4.13：智能贴底 — 用户在底部时新消息自动滚底，翻看历史时不打断
const isPinnedToBottom = ref(true);
// 问题13/§4.13：跳顶/跳底按钮显隐（仅需要时出现）
const showJumpTop = ref(false);
const showJumpBottom = ref(false);

// 问题8/§4.8：组件挂载时拉取当前 Provider 的模型列表
onMounted(() => {
  settingsStore.fetchModels();
});
// 问题8/§4.8：切换 Provider 时重新拉取模型列表
watch(() => settingsStore.settings.activeProvider, (pid) => {
  if (pid) settingsStore.fetchModels(pid);
});

const modelOptions = computed(() => {
  // 问题8/§4.8：优先显示后端拉取的模型列表（含模型名），回退到 Provider 列表
  if (settingsStore.availableModels.length > 0) {
    return settingsStore.availableModels.map((m) => ({ id: m.id, name: m.name }));
  }
  return (settingsStore.settings?.providers || []).map((p: { id: string; name: string; model?: string }) => ({
    id: p.id,
    name: p.model ? `${p.name} (${p.model})` : p.name,
  }));
});

const currentSessionName = computed(() => {
  const s = sessionStore.sessions.find((x) => x.id === sessionStore.activeSessionId);
  return s?.name || "新对话";
});

const activeToolCalls = computed(() =>
  chatStore.activeToolCalls.map((t) => ({ id: t.id, name: t.name, status: t.status }))
);

// §4.1 重构 + 多任务修复：有任务时，承载结构化 STEP/SUMMARY 标记的"脏"assistant 气泡
// 由 TaskCard（步骤 + 行内命令/输出）+ 下方最终总结气泡替代。
// 关键修复：脏气泡按"任务响应消息 id"精确隐藏（taskStore.taskMessageIds 集合），而非按内容 find——
// 这样同会话连续多任务时，历史任务的脏气泡也始终隐藏，最新任务的原始文本不会漏显。
const SUMMARY_MARK = "\u2063SUMMARY\u2063";
/** 是否处于任务流模式（有 plan 或步骤树） */
const hasActiveTask = computed(() => !!taskStore.plan || taskStore.steps.length > 0);
/** 当前活动任务的脏气泡消息：按 useAgent 登记的 activeTaskMessageId 精确匹配（多任务安全） */
const taskAssistantMsg = computed(() => {
  const id = taskStore.activeTaskMessageId;
  if (!id) return undefined;
  return chatStore.messages.find((m) => m.id === id);
});
/** 任务流模式下，隐藏所有已登记的任务脏气泡（含历史任务的），仅渲染用户/系统/普通文本 */
const visibleMessages = computed(() =>
  hasActiveTask.value
    ? chatStore.messages.filter((m) => !taskStore.taskMessageIds.has(m.id))
    : chatStore.messages,
);
/** 最终总结文本：优先结构化 taskStore.summary.overview，回退当前活动脏气泡中 SUMMARY 标记之后的尾部文本 */
const finalSummary = computed(() => {
  if (taskStore.summary?.overview) return taskStore.summary.overview;
  const raw = taskAssistantMsg.value?.content || "";
  const idx = raw.indexOf(SUMMARY_MARK);
  if (idx >= 0) return raw.slice(idx + SUMMARY_MARK.length).trim();
  return "";
});
/** 最终总结气泡用的合成消息对象（供 MessageBubbleV2 渲染干净的回答） */
const syntheticSummaryMsg = computed<ChatMessage>(() => ({
  id: "task-final-summary",
  role: "assistant",
  content: finalSummary.value,
  timestamp: Date.now(),
  streaming: false,
  toolCalls: [],
}));

/** 问题13/§4.13：滚动事件 — 记录贴底状态 + 控制跳顶/跳底按钮显隐 */
function onScroll() {
  const el = scrollRef.value;
  if (!el) return;
  const distFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
  isPinnedToBottom.value = distFromBottom < 50;
  showJumpTop.value = el.scrollTop > 200;
  showJumpBottom.value = distFromBottom > 200;
}

/** 问题13/§4.13：smooth 跳顶/跳底 */
function jumpToTop() {
  scrollRef.value?.scrollTo({ top: 0, behavior: "smooth" });
}
function jumpToBottom() {
  const el = scrollRef.value;
  if (el) el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
}

/** 问题13/§4.13：键盘快捷键 Cmd/Ctrl+Home/End */
function onKeydown(e: KeyboardEvent) {
  if (!(e.ctrlKey || e.metaKey)) return;
  if (e.key === "Home") { e.preventDefault(); jumpToTop(); }
  else if (e.key === "End") { e.preventDefault(); jumpToBottom(); }
}

/** 新消息到达自动滚动到底部 — 仅当用户在底部时（智能贴底，不打断翻看历史） */
watch(
  () => chatStore.messages.length,
  () => {
    if (!isPinnedToBottom.value) return;
    nextTick(() => {
      const el = scrollRef.value;
      if (el) el.scrollTop = el.scrollHeight;
    });
  }
);

/** 发送用户消息（V3 复用 useAgent.sendMessage，问题10/§4.10 支持图片） */
async function onSend(content: string, images?: { dataUrl: string }[]) {
  await agent.sendMessage(content, images);
}

/** 重新生成：复用 useAgent.regenerate（以最近一次用户消息重发） */
async function onRegenerate() {
  await agent.regenerate();
}

/** 危险工具确认：同意 */
function onApprove() {
  const c = chatStore.pendingConfirmation;
  if (c) agent.confirmResponse(c.confirmId, true);
}

/** 危险工具确认：拒绝 */
function onCancel() {
  const c = chatStore.pendingConfirmation;
  if (c) agent.confirmResponse(c.confirmId, false);
}

/** 选择工作目录并切换/新建会话 */
async function onPickWorkspace(path: string) {
  workspacePickerVisible.value = false;
  await projectStore.setWorkspace(path);
}

/** 使用默认工作目录（本机真实默认目录，替代不存在的 /workspace） */
async function onUseDefaultWorkspace() {
  workspacePickerVisible.value = false;
  const def = projectStore.defaultWorkspace || (await projectStore.fetchDefaultWorkspace());
  if (def) await projectStore.setWorkspace(def);
}

/** 输入卡暂未实现的辅助按钮（M2，§18.6.7）：保留 stub，文案改为「即将支持」避免误导用户以为已可用 */
function onStub(label: string) {
  ElMessage.info(`${label}功能即将支持`);
}

/** 点击聊天记录条目，定位到对应消息 */
function scrollToMessage(messageId: string) {
  const el = scrollRef.value?.querySelector(`[data-mid="${messageId}"]`);
  if (el) el.scrollIntoView({ behavior: "smooth", block: "center" });
}
</script>

<style scoped>
.chat-panel-v3 {
  display: flex;
  flex-direction: column;
  height: 100%;
  overflow: hidden;
  background: var(--bg-primary);
  min-width: 0;
}
.cp-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 10px 16px;
  border-bottom: 1px solid var(--border);
  flex-shrink: 0;
}
.cp-title {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 14px;
  font-weight: 600;
  color: var(--text-primary);
}
.cp-actions {
  display: flex;
  gap: 4px;
}
.cp-body {
  flex: 1;
  display: flex;
  overflow: hidden;
  min-height: 0;
}
.cp-messages {
  flex: 1;
  overflow-y: auto;
  padding: 20px 20px 16px;
  min-width: 0;
  /* 问题3：让消息流贴底 — 没有特殊占位元素时，靠 justify-content 把现有消息
     压到 cp-input 上方。空态时 .cp-empty 自己 flex:1 + justify-content:center
     居中显示引导文案，两种状态互不干扰。 */
  display: flex;
  flex-direction: column;
  justify-content: flex-end;
}
.cp-empty {
  /* 问题2：撑满剩余 msgs 高度并居中内容 — 让输入框贴底的同时，引导文案视觉上居中而非贴顶。
     flex:1 把 empty 撑满 cp-messages 的剩余高度，justify-content:center 让内容垂直居中。 */
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8px;
  color: var(--text-muted);
  text-align: center;
  max-width: 420px;
  margin: 0 auto;
}
.cp-empty p {
  font-size: 16px;
  color: var(--text-secondary);
  margin: 4px 0 0;
}
.cp-empty span {
  font-size: 13px;
  max-width: 320px;
  line-height: 1.5;
}
.cp-msg {
  margin-bottom: 18px;
}
.cp-msg-main {
  position: relative;
}
.cp-msg-action {
  position: absolute;
  top: -4px;
  right: 0;
  opacity: 0;
  transition: opacity 0.15s;
}
.cp-msg-main:hover .cp-msg-action {
  opacity: 1;
}
.cp-tool-msg {
  display: flex;
  gap: 8px;
  font-size: 12px;
  color: var(--text-muted);
  background: var(--bg-input);
  border: 1px solid var(--border);
  border-radius: 6px;
  padding: 6px 10px;
}
.cp-tool-label {
  flex-shrink: 0;
  font-weight: 600;
}
.cp-tool-msg pre {
  margin: 0;
  overflow-x: auto;
  max-width: 100%;
}
.cp-system-msg {
  font-size: 12px;
  color: var(--text-muted);
  background: var(--bg-secondary);
  border-left: 2px solid var(--border);
  padding: 6px 10px;
  border-radius: 4px;
}
.cp-running-hint {
  /* 问题6：浮动进度条 — 贴 cp-messages 右上角，不挤占消息流。点击可跳转到底部。 */
  position: sticky;
  top: 0;
  align-self: flex-end;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  color: var(--accent);
  background: var(--bg-input);
  border: 1px solid var(--accent);
  padding: 4px 10px;
  border-radius: 999px;
  margin: -8px 0 8px auto;
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.2);
  z-index: 5;
}
.cp-input {
  flex-shrink: 0;
  padding: 12px 20px 16px;
  display: flex;
  justify-content: center;
}

/* 问题13/§4.13：浮动跳顶/跳底按钮 */
.cp-jump-btn {
  position: absolute;
  right: 16px;
  width: 32px;
  height: 32px;
  border-radius: 50%;
  background: var(--bg-elevated, var(--bg-input));
  border: 1px solid var(--border);
  display: flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  opacity: 0.5;
  transition: opacity 0.2s;
  z-index: 10;
  color: var(--text-secondary);
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.15);
}
.cp-jump-btn:hover {
  opacity: 1;
  color: var(--accent);
  border-color: var(--accent);
}
.cp-jump-top {
  top: 12px;
}
.cp-jump-bottom {
  bottom: 12px;
}
/* 问题3/§4.3：对话区内联 InterruptCard 样式（贴左对齐 assistant，微微高亮） */
.cp-interrupt-inline {
  margin: 8px 0;
  align-self: flex-start;
  max-width: 85%;
}

.cp-fade-enter-active, .cp-fade-leave-active {
  transition: opacity 0.2s;
}
.cp-fade-enter-from, .cp-fade-leave-to {
  opacity: 0;
}
</style>
