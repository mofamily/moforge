<template>
  <div class="app-v2-container">
    <!-- 左侧栏：任务列表 + 计划监控 -->
    <SidebarV2
      :width="leftWidth"
      :collapsed="leftCollapsed"
      :task-groups="taskGroups"
      :selected-task-id="selectedTaskId"
      @new-task="handleNewTask"
      @select-task="handleSelectTask"
      @context-menu="handleTaskContextMenu"
    />

    <div class="resize-handle" v-if="!leftCollapsed" @mousedown="startResize('left', $event)" />
    <div class="sidebar-toggle sidebar-toggle-left" @click="leftCollapsed = !leftCollapsed">
      {{ leftCollapsed ? '>' : '<' }}
    </div>

    <!-- 中间对话区 -->
    <main class="main-area">
      <div class="main-header">
        <button
          class="panel-toggle panel-toggle-left"
          :title="leftCollapsed ? '展开左侧面板' : '收起左侧面板'"
          @click="leftCollapsed = !leftCollapsed"
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
            <polyline v-if="leftCollapsed" points="15 18 9 12 15 6" />
            <polyline v-else points="9 18 15 12 9 6" />
          </svg>
        </button>
        <StatusBar />
        <button
          class="panel-toggle panel-toggle-right"
          :title="rightCollapsed ? '展开右侧面板' : '收起右侧面板'"
          @click="rightCollapsed = !rightCollapsed"
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
            <polyline v-if="rightCollapsed" points="9 18 15 12 9 6" />
            <polyline v-else points="15 18 9 12 15 6" />
          </svg>
        </button>
      </div>
      <div class="main-content">
        <ChatPanelV2
          ref="chatPanelRef"
          :messages="chatStore.messages"
          :is-streaming="agent.isRunning.value"
          :active-tool-calls="chatStore.activeToolCalls"
          :model-id="settingsStore.settings?.activeProvider || ''"
          :model-options="modelOptions"
          :workspace-path="projectStore.currentWorkspace"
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
          v-if="projectStore.selectedFile && !showFilePreview"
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

    <!-- 右侧栏：工作目录 -->
    <RightPanelV2
      :width="rightWidth"
      :collapsed="rightCollapsed"
      :task-name="currentTask?.name"
      :workspace-path="projectStore.currentWorkspace"
      @file-click="handleFilePreview"
    />

    <!-- 工作目录选择弹窗 -->
    <WorkspacePicker
      :visible="showWorkspacePicker"
      :default-path="'/workspace'"
      @close="showWorkspacePicker = false"
      @confirm="handleWorkspaceConfirmed"
      @use-default="handleWorkspaceConfirmed('/workspace')"
    />

    <!-- 文件预览弹窗 -->
    <FilePreviewModal
      :visible="showFilePreview"
      :file-path="previewFilePath"
      @close="showFilePreview = false"
    />

    <!-- 设置面板 -->
    <SettingsPanel
      v-if="settingsStore.isOpen"
      @close="settingsStore.closeSettings"
    />
  </div>
</template>

<script setup lang="ts">
import { ref, computed, watch, onMounted, onUnmounted } from "vue";
import SidebarV2 from "./components/SidebarV2.vue";
import ChatPanelV2 from "./components/ChatPanelV2.vue";
import RightPanelV2 from "./components/RightPanelV2.vue";
import CodeEditor from "./components/CodeEditor.vue";
import SettingsPanel from "./components/SettingsPanel.vue";
import StatusBar from "./components/StatusBar.vue";
import WorkspacePicker from "./components/WorkspacePicker.vue";
import FilePreviewModal from "./components/FilePreviewModal.vue";
import { useChatStore } from "./stores/chat";
import { useSettingsStore } from "./stores/settings";
import { useProjectStore } from "./stores/project";
import { useTaskMetaStore, type TaskMeta } from "./stores/taskMeta";
import { useSessionStore } from "./stores/session";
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
const sessionStore = useSessionStore();
const agent = useAgent();

const chatPanelRef = ref();
const selectedTaskId = ref<string>();
const currentMode = ref("code");
const showWorkspacePicker = ref(false);
const showFilePreview = ref(false);
const previewFilePath = ref("");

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

const modelOptions = computed(() => {
  const providers = settingsStore.settings?.providers || [];
  return providers.map((p: { id: string; name: string }) => ({
    id: p.id,
    name: p.name,
  }));
});

const currentTask = computed<TaskMeta | undefined>(() => {
  if (!selectedTaskId.value) return undefined;
  return taskMetaStore.getTask(selectedTaskId.value);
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

// 面板宽度管理
const leftWidth = ref(loadWidth("left-width-v2", 280));
const rightWidth = ref(loadWidth("right-width-v2", 320));
const leftCollapsed = ref(localStorage.getItem("left-collapsed-v2") === "true");
const rightCollapsed = ref(localStorage.getItem("right-collapsed-v2") === "true");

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
  resizeStartWidth = target === "left" ? leftWidth.value : rightWidth.value;
  document.addEventListener("mousemove", onResize);
  document.addEventListener("mouseup", stopResize);
  document.body.style.cursor = "col-resize";
  document.body.style.userSelect = "none";
  e.preventDefault();
}

function onResize(e: MouseEvent) {
  if (!resizing) return;
  const delta = e.clientX - resizeStartX;
  if (resizing === "left") {
    leftWidth.value = Math.max(200, Math.min(500, resizeStartWidth + delta));
    leftCollapsed.value = false;
  } else if (resizing === "right") {
    rightWidth.value = Math.max(200, Math.min(600, resizeStartWidth - delta));
    rightCollapsed.value = false;
  }
}

function stopResize() {
  if (resizing === "left") localStorage.setItem("left-width-v2", String(leftWidth.value));
  else if (resizing === "right") localStorage.setItem("right-width-v2", String(rightWidth.value));
  resizing = null;
  document.removeEventListener("mousemove", onResize);
  document.removeEventListener("mouseup", stopResize);
  document.body.style.cursor = "";
  document.body.style.userSelect = "";
}

watch(leftCollapsed, (v) => localStorage.setItem("left-collapsed-v2", String(v)));
watch(rightCollapsed, (v) => localStorage.setItem("right-collapsed-v2", String(v)));

// 文件树点击 → 弹窗预览
watch(() => projectStore.selectedFile, (fp) => {
  if (fp && projectStore.fileContent[fp]) {
    previewFilePath.value = fp;
    showFilePreview.value = true;
  }
});

// 任务与会话绑定
async function handleSelectTask(taskId: string) {
  if (selectedTaskId.value === taskId) return;
  selectedTaskId.value = taskId;
  const task = taskMetaStore.getTask(taskId);
  if (task?.sessionId) {
    await sessionStore.switchSession(task.sessionId);
    projectStore.setSessionId(task.sessionId);
    projectStore.loadFileTree();
  }
}

async function handleNewTask() {
  showWorkspacePicker.value = true;
}

async function handleWorkspaceConfirmed(dirPath: string) {
  showWorkspacePicker.value = false;

  // 检查是否已有任务绑定同一工作空间，避免重复创建
  for (const task of taskMetaStore.tasks) {
    if (task.status === "active" || task.status === "draft") {
      const session = sessionStore.sessions.find((s: any) => s.id === task.sessionId);
      if (session?.projectPath === dirPath) {
        // 已存在同目录任务，直接切换
        selectedTaskId.value = task.id;
        await sessionStore.switchSession(task.sessionId);
        projectStore.setSessionId(task.sessionId);
        projectStore.loadFileTree();
        return;
      }
    }
  }

  const name = dirPath.split("/").filter(Boolean).pop() || "新任务";
  // 先创建 session
  const session = await sessionStore.createSession(name, dirPath);
  // 再创建 task 并绑定 session
  const task = taskMetaStore.createTask(name, session.id);
  // 设置工作目录
  await projectStore.setWorkspace(dirPath);
  projectStore.setSessionId(session.id);
  // 选中新任务
  selectedTaskId.value = task.id;
}

function handleTaskContextMenu(id: string, event: MouseEvent) {
  // 上下文菜单：这里简单实现重命名和删除
  const task = taskMetaStore.getTask(id);
  if (!task) return;
  const actions = [
    { label: "重命名", action: () => handleRenameTask(id) },
    { label: "置顶", action: () => taskMetaStore.pinTask(id) },
    { label: "存档", action: () => taskMetaStore.archiveTask(id) },
    { label: "删除", action: () => taskMetaStore.deleteTask(id) },
  ];
  // 简单 prompt 实现
  const choice = prompt(`操作「${task.name}」:\n1.重命名 2.置顶 3.存档 4.删除`);
  if (!choice) return;
  const idx = parseInt(choice) - 1;
  if (idx >= 0 && idx < actions.length) actions[idx].action();
}

function handleRenameTask(id: string) {
  const name = prompt("新名称");
  if (name) taskMetaStore.renameTask(id, name);
}

// 文件预览
function handleFilePreview(filePath: string) {
  previewFilePath.value = filePath;
  showFilePreview.value = true;
}

// 工作目录选择
function handlePickWorkspace() {
  showWorkspacePicker.value = true;
}

// 发送与停止
async function handleSend(content: string) {
  if (!selectedTaskId.value) {
    // 如果没有选中任务，自动创建
    const defaultName = "默认任务";
    const session = await sessionStore.createSession(defaultName, "/workspace");
    const task = taskMetaStore.createTask(defaultName, session.id);
    selectedTaskId.value = task.id;
    await projectStore.setWorkspace("/workspace");
  }
  // 确保 task 有 sessionId
  const task = taskMetaStore.getTask(selectedTaskId.value!);
  if (task && !task.sessionId) {
    const session = await sessionStore.createSession(task.name, projectStore.rootPath);
    taskMetaStore.setSessionId(task.id, session.id);
    await sessionStore.switchSession(session.id);
  }
  await agent.sendMessage(content);
}

function handleStop() {
  agent.cancelRequest();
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

.main-header {
  display: flex;
  align-items: stretch;
  flex-shrink: 0;
}

.panel-toggle {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  background: var(--bg-secondary);
  border: none;
  cursor: pointer;
  color: var(--text-muted);
  flex-shrink: 0;
  transition: color 0.15s, background 0.15s;
}

.panel-toggle:hover {
  color: var(--text-primary);
  background: var(--bg-tertiary);
}

.panel-toggle-left {
  border-right: 1px solid var(--border);
}

.panel-toggle-right {
  border-left: 1px solid var(--border);
}

.main-header > :nth-child(2) {
  flex: 1;
}

.main-content {
  flex: 1;
  display: flex;
  overflow: hidden;
}
</style>
