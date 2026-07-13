<template>
  <div class="app-v2-container">
    <SidebarV2
      :width="sidebarWidth"
      :collapsed="sidebarCollapsed"
      :task-groups="taskGroups"
      :selected-task-id="selectedTaskId"
      :workspace-path="projectStore.rootPath"
      @new-task="handleNewTask"
      @select-task="(id: string) => selectedTaskId = id"
      @rename-task="(id: string) => handleRenameTask(id)"
      @pin-task="(id: string) => taskMetaStore.pinTask(id)"
      @group-task="(id: string, gid?: string) => handleGroupTask(id, gid)"
      @export-task="(id: string) => handleExportTask(id)"
      @archive-task="(id: string) => taskMetaStore.archiveTask(id)"
    >
      <template #sessions>
        <SessionList />
      </template>
    </SidebarV2>

    <div class="resize-handle" v-if="!sidebarCollapsed" @mousedown="startResize('sidebar', $event)" />
    <div class="sidebar-toggle sidebar-toggle-left" @click="sidebarCollapsed = !sidebarCollapsed">
      {{ sidebarCollapsed ? '>' : '<' }}
    </div>

    <main class="main-area">
      <StatusBar />
      <div class="main-content">
        <ChatPanelV2
          ref="chatPanelRef"
          :messages="chatStore.messages"
          :is-streaming="agent.isRunning.value"
          :active-tool-calls="chatStore.activeToolCalls"
          :model-id="settingsStore.settings?.activeProvider || ''"
          :model-options="modelOptions"
          :workspace-path="projectStore.rootPath"
          :modes="modes"
          :current-mode="currentMode"
          :quick-actions="quickActions"
          @send="handleSend"
          @stop="handleStop"
          @update:mode="(m: string) => currentMode = m"
          @quick-action="handleQuickAction"
          @pick-workspace="handlePickWorkspace"
        />
        <CodeEditor
          v-if="projectStore.selectedFile"
          :file-path="projectStore.selectedFile"
          :content="projectStore.fileContent[projectStore.selectedFile] || ''"
          @close="projectStore.selectedFile = null"
        />
      </div>
    </main>

    <div class="resize-handle" v-if="!rightCollapsed" @mousedown="startResize('right', $event)" />
    <div class="sidebar-toggle sidebar-toggle-right" @click="rightCollapsed = !rightCollapsed">
      {{ rightCollapsed ? '<' : '>' }}
    </div>

    <RightPanelV2
      :width="rightWidth"
      :collapsed="rightCollapsed"
      :tabs="rightTabs"
      :model-value="rightTab"
      @update:model-value="(tab: string) => rightTab = tab"
    >
      <template #task>
        <TaskPanel />
      </template>
      <template #preview>
        <FilePreviewPanel ref="previewPanelRef" />
      </template>
      <template #activities>
        <ActivityFeed
          :items="activityItems"
          @dismiss="(id: string) => dismissActivity(id)"
        />
      </template>
    </RightPanelV2>

    <SettingsPanel
      v-if="settingsStore.isOpen"
      @close="settingsStore.closeSettings"
    />
  </div>
</template>

<script setup lang="ts">
/**
 * 应用根组件（V2 布局）。
 *
 * 职责：新版三栏布局装配 —— 左侧任务/会话侧边栏（SidebarV2）、中部聊天与代码编辑
 * （ChatPanelV2 + CodeEditor）、右侧带「任务 / 预览 / 通知」选项卡的面板（RightPanelV2），
 * 并托管设置面板。本组件无 props/emits，仅作为页面装配根，交互通过各 store 串联。
 */
import { ref, computed, watch, onMounted, onUnmounted } from "vue";
import SidebarV2 from "./components/SidebarV2.vue";
import ChatPanelV2 from "./components/ChatPanelV2.vue";
import RightPanelV2 from "./components/RightPanelV2.vue";
import CodeEditor from "./components/CodeEditor.vue";
import SettingsPanel from "./components/SettingsPanel.vue";
import StatusBar from "./components/StatusBar.vue";
import SessionList from "./components/SessionList.vue";
import TaskPanel from "./components/TaskPanel.vue";
import FilePreviewPanel from "./components/FilePreviewPanel.vue";
import ActivityFeed from "./components/ActivityFeed.vue";
import { useChatStore } from "./stores/chat";
import { useSettingsStore } from "./stores/settings";
import { useProjectStore } from "./stores/project";
import { useTaskMetaStore, type TaskMeta } from "./stores/taskMeta";
import { useAgent } from "./composables/useAgent";

interface TaskGroup {
  key: string;
  label: string;
  items: { id: string; name: string; pinned: boolean; groupId?: string }[];
}

const chatStore = useChatStore();
const settingsStore = useSettingsStore();
const projectStore = useProjectStore();
const taskMetaStore = useTaskMetaStore();
const agent = useAgent();

const chatPanelRef = ref();
const previewPanelRef = ref();
const selectedTaskId = ref<string>();
const rightTab = ref("task");
const currentMode = ref("code");

const modes = [
  { id: "office", label: "日常办公" },
  { id: "code", label: "代码开发" },
  { id: "design", label: "设计创意" },
];

const quickActions = [
  { id: "analyze", label: "代码分析" },
  { id: "refactor", label: "重构优化" },
  { id: "test", label: "编写测试" },
  { id: "deploy", label: "部署上线" },
  { id: "docs", label: "生成文档" },
];

const rightTabs = [
  { id: "task", label: "任务" },
  { id: "preview", label: "预览" },
  { id: "activities", label: "通知" },
];

const activityItems = ref<Array<{
  id: string; type: "info" | "success" | "warning";
  title: string; description: string; timestamp: number;
}>>([]);

const modelOptions = computed(() => {
  const providers = settingsStore.settings?.providers || [];
  return providers.map((p: { id: string; name: string }) => ({
    id: p.id,
    name: p.name,
  }));
});

const taskGroups = computed<TaskGroup[]>(() => {
  const pinned = taskMetaStore.pinnedTasks.filter((t) => t.status !== "archived");
  const active = taskMetaStore.activeTasks.filter((t) => !t.pinned);
  const draft = taskMetaStore.draftTasks;
  const completed = taskMetaStore.completedTasks;

  const groups: TaskGroup[] = [];
  if (pinned.length) groups.push({ key: "pinned", label: "置顶", items: pinned.map(serialize) });
  if (draft.length) groups.push({ key: "draft", label: "草稿", items: draft.map(serialize) });
  if (active.length) groups.push({ key: "active", label: "进行中", items: active.map(serialize) });
  if (completed.length) groups.push({ key: "completed", label: "已完成", items: completed.map(serialize) });
  return groups;
});

function serialize(t: TaskMeta) {
  return { id: t.id, name: t.name, pinned: t.pinned, groupId: t.groupId };
}

const sidebarWidth = ref(loadWidth("sidebar-width-v2", 260));
const rightWidth = ref(loadWidth("right-width-v2", 320));
const sidebarCollapsed = ref(localStorage.getItem("sidebar-collapsed-v2") === "true");
const rightCollapsed = ref(localStorage.getItem("right-collapsed-v2") !== "false");

let resizing: string | null = null;
let resizeStartX = 0;
let resizeStartWidth = 0;

function loadWidth(key: string, fallback: number): number {
  const saved = localStorage.getItem(key);
  return saved ? parseInt(saved, 10) : fallback;
}

function startResize(target: string, e: MouseEvent) {
  resizing = target;
  resizeStartX = e.clientX;
  resizeStartWidth = target === "sidebar" ? sidebarWidth.value : rightWidth.value;
  document.addEventListener("mousemove", onResize);
  document.addEventListener("mouseup", stopResize);
  document.body.style.cursor = "col-resize";
  document.body.style.userSelect = "none";
  e.preventDefault();
}

function onResize(e: MouseEvent) {
  if (!resizing) return;
  const delta = e.clientX - resizeStartX;
  if (resizing === "sidebar") {
    sidebarWidth.value = Math.max(160, Math.min(500, resizeStartWidth + delta));
    sidebarCollapsed.value = false;
  } else if (resizing === "right") {
    rightWidth.value = Math.max(160, Math.min(600, resizeStartWidth - delta));
    rightCollapsed.value = false;
  }
}

function stopResize() {
  if (resizing === "sidebar") localStorage.setItem("sidebar-width-v2", String(sidebarWidth.value));
  else if (resizing === "right") localStorage.setItem("right-width-v2", String(rightWidth.value));
  resizing = null;
  document.removeEventListener("mousemove", onResize);
  document.removeEventListener("mouseup", stopResize);
  document.body.style.cursor = "";
  document.body.style.userSelect = "";
}

watch(sidebarCollapsed, (v) => localStorage.setItem("sidebar-collapsed-v2", String(v)));
watch(rightCollapsed, (v) => localStorage.setItem("right-collapsed-v2", String(v)));
watch(() => projectStore.selectedFile, (fp) => {
  if (fp && previewPanelRef.value) {
    previewPanelRef.value.openFile(fp);
    rightTab.value = "preview";
  }
});

async function handleSend(content: string) {
  await agent.sendMessage(content);
}

function handleStop() {
  agent.cancelRequest();
}

function handleNewTask() {
  const task = taskMetaStore.createTask("未命名任务", "");
  selectedTaskId.value = task.id;
}

function handleRenameTask(id: string) {
  const name = prompt("重命名任务");
  if (name) taskMetaStore.renameTask(id, name);
}

function handleGroupTask(id: string, groupId?: string) {
  const name = prompt("新建分组名称");
  if (name) taskMetaStore.groupTask(id, name);
}

function handleExportTask(id: string) {
  const task = taskMetaStore.getTask(id);
  if (!task) return;
  const msgs = chatStore.messages.map((m) => `[${m.role}] ${m.content}`).join("\n\n");
  const blob = new Blob([msgs], { type: "text/markdown" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `${task.name}.md`;
  a.click();
  URL.revokeObjectURL(url);
}

function handleQuickAction(id: string) {
  const prompts: Record<string, string> = {
    analyze: "请分析当前项目的代码结构",
    refactor: "请帮我重构以下代码",
    test: "请为以下代码编写测试",
    deploy: "请帮我准备部署",
    docs: "请为以下代码生成文档",
  };
  if (prompts[id]) handleSend(prompts[id]);
}

function handlePickWorkspace() {
  projectStore.loadFileTree();
}

function dismissActivity(id: string) {
  activityItems.value = activityItems.value.filter((a) => a.id !== id);
}

onMounted(async () => {
  agent.initialize();
  settingsStore.initTheme?.();
  await settingsStore.loadFromServer?.();
});

onUnmounted(() => {
  document.removeEventListener("mousemove", onResize);
  document.removeEventListener("mouseup", stopResize);
});
</script>

<style scoped>
.app-v2-container {
  display: flex;
  height: 100vh;
  overflow: hidden;
  background: var(--bg-primary);
  color: var(--text-primary);
  position: relative;
}

.resize-handle {
  width: 4px;
  cursor: col-resize;
  background: transparent;
  flex-shrink: 0;
  transition: background 0.15s;
  z-index: 10;
}

.resize-handle:hover {
  background: var(--accent);
  opacity: 0.6;
}

.sidebar-toggle {
  position: absolute;
  top: 50%;
  transform: translateY(-50%);
  width: 16px;
  height: 48px;
  display: flex;
  align-items: center;
  justify-content: center;
  background: var(--bg-tertiary);
  border: 1px solid var(--border);
  border-radius: 4px;
  color: var(--text-muted);
  font-size: 12px;
  cursor: pointer;
  z-index: 20;
  transition: color 0.15s, background 0.15s;
}

.sidebar-toggle:hover {
  color: var(--text-primary);
  background: var(--bg-input);
}

.sidebar-toggle-left { left: 0; }
.sidebar-toggle-right { right: 0; }

.main-area {
  flex: 1;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  min-width: 300px;
}

.main-content {
  flex: 1;
  display: flex;
  overflow: hidden;
}
</style>
