<template>
  <div class="chat-panel-v3">
    <div class="cp-header">
      <div class="cp-title">
        <el-icon><ChatDotRound /></el-icon>
        <span>{{ sessionStore.activeSessionId ? currentSessionName : "新对话" }}</span>
      </div>
      <div class="cp-actions">
        <WorkspaceIndicator :path="projectStore.rootPath" :clickable="false" />
        <el-button text size="small" :icon="Clock" :type="historyOpen ? 'primary' : 'default'" @click="historyOpen = !historyOpen">
          聊天记录
        </el-button>
        <el-button text size="small" :icon="Download" @click="exportOpen = true">导出</el-button>
      </div>
    </div>

    <div class="cp-body">
      <div class="cp-messages" ref="scrollRef" @scroll="onScroll" @keydown="onKeydown" tabindex="0">
        <div v-if="!chatStore.messages.length" class="cp-empty">
          <el-icon :size="40"><ChatDotRound /></el-icon>
          <p>开始与 WorkBuddy 对话吧</p>
          <span>输入需求，Agent 会自动规划任务、调用工具并完成编码。</span>
        </div>

        <div
          v-for="m in chatStore.messages"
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

        <div v-if="agent.isRunning.value" class="cp-running-hint">
          <el-icon class="is-loading"><Loading /></el-icon> Agent 正在执行…
        </div>

        <!-- 问题3/§4.3：HITL 中断卡在对话区渲染 — 用户无需翻右栏/右下浮窗即可确认 -->
        <InterruptCard
          v-if="taskStore.pendingInterrupt"
          :interrupt="taskStore.pendingInterrupt"
          class="cp-interrupt-inline"
        />

        <!-- 问题12/§4.12：对话区内联步骤视图 — 最近 5 步进度，用户无需翻右栏 -->
        <InlineStepView
          v-for="step in recentSteps"
          :key="step.id"
          :step="step"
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
      :default-path="projectStore.rootPath || '/workspace'"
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
import WorkspaceIndicator from "./WorkspaceIndicator.vue";
import InterruptCard from "./InterruptCard.vue";
import InlineStepView from "./InlineStepView.vue";
import { useChatStore } from "../stores/chat";
import { useSettingsStore } from "../stores/settings";
import { useProjectStore } from "../stores/project";
import { useSessionStore } from "../stores/session";
import { useTaskStore } from "../stores/task";
import { useAgent } from "../composables/useAgent";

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

/** 问题12/§4.12：对话区内联步骤 — 最近 5 步（执行中+刚完成），避免对话区被刷满 */
const recentSteps = computed(() => {
  const steps = taskStore.steps;
  // 优先显示 running，其次最近完成的，最多 5 步
  const running = steps.filter((s) => s.status === "running");
  const recent = steps.filter((s) => s.status !== "running" && s.status !== "pending").slice(-5);
  return [...running, ...recent].slice(-5);
});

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

/** 使用默认工作目录 */
async function onUseDefaultWorkspace() {
  workspacePickerVisible.value = false;
  await projectStore.setWorkspace(projectStore.rootPath || "/workspace");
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
  padding: 20px;
  min-width: 0;
}
.cp-empty {
  height: 100%;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8px;
  color: var(--text-muted);
  text-align: center;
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
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  color: var(--accent);
  padding: 8px 0;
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
