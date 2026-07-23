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
      <div class="cp-messages" ref="scrollRef">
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
        @send="(c: string) => onSend(c)"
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
import { ref, computed, watch, nextTick } from "vue";
import { ElMessage } from "element-plus";
import { ChatDotRound, Clock, Download, Loading } from "@element-plus/icons-vue";
import MessageBubbleV2 from "./MessageBubbleV2.vue";
import MessageActionMenu from "./MessageActionMenu.vue";
import ChatHistoryPanel from "./ChatHistoryPanel.vue";
import TaskInputCard from "./TaskInputCard.vue";
import ConfirmDialog from "./ConfirmDialog.vue";
import WorkspacePicker from "./WorkspacePicker.vue";
import ExportDialog from "./ExportDialog.vue";
import WorkspaceIndicator from "./WorkspaceIndicator.vue";
import { useChatStore } from "../stores/chat";
import { useSettingsStore } from "../stores/settings";
import { useProjectStore } from "../stores/project";
import { useSessionStore } from "../stores/session";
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
const agent = useAgent();

const scrollRef = ref<HTMLElement>();
const historyOpen = ref(false);
const workspacePickerVisible = ref(false);
const exportOpen = ref(false);

const modelOptions = computed(() =>
  (settingsStore.settings?.providers || []).map((p: { id: string; name: string }) => ({
    id: p.id,
    name: p.name,
  }))
);

const currentSessionName = computed(() => {
  const s = sessionStore.sessions.find((x) => x.id === sessionStore.activeSessionId);
  return s?.name || "新对话";
});

const activeToolCalls = computed(() =>
  chatStore.activeToolCalls.map((t) => ({ id: t.id, name: t.name, status: t.status }))
);

/** 新消息到达自动滚动到底部 */
watch(
  () => chatStore.messages.length,
  () => {
    nextTick(() => {
      const el = scrollRef.value;
      if (el) el.scrollTop = el.scrollHeight;
    });
  }
);

/** 发送用户消息（V3 复用 useAgent.sendMessage） */
async function onSend(content: string) {
  await agent.sendMessage(content);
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
</style>
