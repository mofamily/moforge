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

        <div v-if="!chatStore.messages.length && !agent.isRunning.value" class="cp-empty">
          <div class="cp-empty-logo">
            <svg width="56" height="56" viewBox="0 0 64 64" fill="none">
              <circle cx="32" cy="32" r="28" fill="var(--bg-input)" />
              <rect x="16" y="20" width="32" height="28" rx="5" fill="var(--accent)" />
              <circle cx="44" cy="28" r="5" fill="#16161e" />
              <circle cx="44" cy="39" r="5" fill="#16161e" />
            </svg>
          </div>
          <h2 class="cp-empty-title">开始与 WorkBuddy 对话</h2>
          <p class="cp-empty-sub">描述你的需求，Agent 会自动规划任务、调用工具并完成编码。</p>

          <div class="cp-empty-suggestions">
            <button
              v-for="(s, i) in suggestions"
              :key="i"
              class="cp-suggestion"
              @click="onSend(s)"
            >
              <el-icon><MagicStick /></el-icon>
              <span>{{ s }}</span>
            </button>
          </div>

          <p class="cp-empty-hint">提示：底部输入框按 Enter 发送，Shift + Enter 换行</p>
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

        <!-- 问题6：规划/执行状态指示器（替换原右上角浮动条）—
             贴对话流最底部：规划期展示「正在分析需求…」，其下方紧跟「Agent 正在执行…」，
             对话结束后随 isRunning 置 false 自动消失，不再残留。 -->
        <div v-if="agent.isRunning.value" class="cp-planning-block">
          <div v-if="agent.planningStatus.value" class="cp-planning-line">
            <el-icon class="is-loading"><Loading /></el-icon>
            <span>{{ agent.planningStatus.value }}</span>
          </div>
          <div class="cp-running-line">
            <el-icon class="is-loading"><Loading /></el-icon>
            <span :class="{ 'is-error': agent.error?.value }">{{ agent.error?.value ? '执行出错' : 'Agent 正在执行…' }}</span>
          </div>
        </div>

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
        :model-id="settingsStore.activeProvider?.model || ''"
        :models="modelOptions"
        :workspace-path="projectStore.rootPath"
        :workspace-readonly="!!projectStore.rootPath"
        :running="agent.isRunning.value"
        placeholder="描述你的需求，Enter 发送，Shift+Enter 换行"
        @send="(c: string, imgs?: { dataUrl: string }[]) => onSend(c, imgs)"
        @stop="agent.cancelRequest()"
        @update:model-id="(v: string) => settingsStore.setActiveModel(v)"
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
      @close="onWorkspacePickerClose"
      @confirm="(p: string) => onPickWorkspace(p)"
      @use-default="onUseDefaultWorkspace"
    />
    <ExportDialog :visible="exportOpen" :messages="chatStore.messages" @close="exportOpen = false" />
  </div>
</template>

<script setup lang="ts">
import { ref, computed, watch, nextTick, onMounted } from "vue";
import { ElMessage } from "element-plus";
import { ChatDotRound, Clock, Download, Loading, Top, Bottom, MagicStick } from "@element-plus/icons-vue";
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

/** 首屏欢迎页的示例提示，点击直接发送 */
const suggestions = [
  "帮我在当前项目里新建一个用户登录模块",
  "审查这段代码并给出优化建议",
  "解释一下 Vue 3 的响应式原理",
  "把这个 Python 脚本改成 TypeScript",
];

const scrollRef = ref<HTMLElement>();
const historyOpen = ref(false);
const workspacePickerVisible = ref(false);
const exportOpen = ref(false);

// 用户未选择工作目录就发送消息时，先把内容挂起，等 WorkspacePicker 确认后再发
const pendingSend = ref<{ content: string; images?: { dataUrl: string }[] } | null>(null);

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
  // 二级结构：模型列表来自「当前厂商」自身缓存的 models 字段（fetchModels 实时拉取后写入）
  const provider = settingsStore.activeProvider;
  if (provider?.models && provider.models.length > 0) {
    return provider.models.map((m) => ({ id: m.id, name: m.name }));
  }
  // 回退：厂商默认单模型（避免下拉空白）
  if (provider) {
    return [{ id: provider.model, name: provider.model }];
  }
  return [];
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
  // 若当前没有会话/工作目录，先挂起消息并弹出工作目录选择器，选完再发
  if (!sessionStore.activeSessionId || !projectStore.rootPath) {
    pendingSend.value = { content, images };
    workspacePickerVisible.value = true;
    return;
  }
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
  // 若本次弹窗是由发送消息触发，目录选定后自动把挂起的消息发出去
  if (pendingSend.value) {
    const { content, images } = pendingSend.value;
    pendingSend.value = null;
    await agent.sendMessage(content, images);
  }
}

/** 使用默认工作目录（本机真实默认目录，替代不存在的 /workspace） */
async function onUseDefaultWorkspace() {
  workspacePickerVisible.value = false;
  const def = projectStore.defaultWorkspace || (await projectStore.fetchDefaultWorkspace());
  if (def) await projectStore.setWorkspace(def);
  // 若本次弹窗是由发送消息触发，目录选定后自动把挂起的消息发出去
  if (pendingSend.value) {
    const { content, images } = pendingSend.value;
    pendingSend.value = null;
    await agent.sendMessage(content, images);
  }
}

/** 选择器关闭时清理挂起状态，避免用户取消后残留 */
function onWorkspacePickerClose() {
  workspacePickerVisible.value = false;
  pendingSend.value = null;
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
  flex: 1;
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
  /* 问题3：让消息流贴底 — 旧实现用 justify-content: flex-end，但 flex 滚动容器
     在内容超高时会把顶部溢出挤到容器之上、滚动条无法上滚（经典 flex overflow 坑）。
     改用「首个子元素 margin-top:auto」等价技巧：内容少时把首元素推到底部（同样贴底），
     内容多时 auto 边距归零、从顶部正常滚动，彻底规避该 bug。 */
  display: flex;
  flex-direction: column;
}
/* 贴底技巧：首个在流子元素吃掉顶部剩余空间；溢出时归零 → 可正常上滚 */
.cp-messages > :first-child:not(.cp-jump-btn) {
  margin-top: auto;
}
.cp-empty {
  /* 问题2：撑满剩余 msgs 高度并居中内容 — 让输入框贴底的同时，引导文案视觉上居中而非贴顶。
     flex:1 把 empty 撑满 cp-messages 的剩余高度，justify-content:center 让内容垂直居中。 */
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 10px;
  color: var(--text-muted);
  text-align: center;
  max-width: 560px;
  margin: 0 auto;
  padding: 24px 16px;
}
.cp-empty-logo {
  margin-bottom: 4px;
  filter: drop-shadow(0 4px 12px rgba(var(--accent-rgb), 0.25));
}
.cp-empty-title {
  font-size: 22px;
  font-weight: 700;
  color: var(--text-primary);
  margin: 0;
  letter-spacing: -0.5px;
}
.cp-empty-sub {
  font-size: 14px;
  color: var(--text-secondary);
  margin: 0;
  line-height: 1.6;
  max-width: 420px;
}
.cp-empty-suggestions {
  display: grid;
  grid-template-columns: repeat(2, 1fr);
  gap: 10px;
  margin: 16px 0 4px;
  width: 100%;
  max-width: 520px;
}
.cp-suggestion {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 11px 14px;
  background: var(--bg-card, var(--bg-secondary));
  border: 1px solid var(--border);
  border-radius: 10px;
  color: var(--text-secondary);
  font-size: 13px;
  cursor: pointer;
  text-align: left;
  transition: all 0.18s ease;
}
.cp-suggestion:hover {
  border-color: var(--accent);
  color: var(--text-primary);
  background: rgba(var(--accent-rgb), 0.06);
  transform: translateY(-1px);
}
.cp-suggestion .el-icon {
  color: var(--accent);
  flex-shrink: 0;
}
.cp-empty-hint {
  font-size: 12px;
  color: var(--text-muted);
  margin: 8px 0 0;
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
.cp-planning-block {
  /* 问题6：规划/执行状态指示器 — 内联于对话流底部，紧贴消息，不浮动到右上角。 */
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin: 4px 0 2px;
  padding: 8px 12px;
  background: var(--bg-secondary, #f5f7fa);
  border: 1px solid var(--border, #e4e7ed);
  border-radius: 8px;
  align-self: flex-start;
  max-width: 90%;
}
.cp-planning-line,
.cp-running-line {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  color: var(--text-secondary, #909399);
}
.cp-running-line {
  color: var(--accent, #409eff);
}
.cp-running-line .is-error {
  color: #f56c6c;
  font-weight: 600;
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
