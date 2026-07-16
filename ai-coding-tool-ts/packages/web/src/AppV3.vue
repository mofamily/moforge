<template>
  <div class="app-v3-container">
    <SidebarV3
      :width="sidebarWidth"
      :collapsed="sidebarCollapsed"
      :task-groups="taskGroups"
      :selected-task-id="selectedTaskId"
      :workspace-path="projectStore.rootPath"
      @new-task="createModalVisible = true"
      @select-task="(id: string) => handleSelectTask(id)"
      @rename-task="(id: string) => handleRenameTask(id)"
      @pin-task="(id: string) => taskMetaStore.pinTask(id)"
      @group-task="(id: string, gid?: string) => handleGroupTask(id, gid)"
      @export-task="(id: string) => handleExportTask(id)"
      @archive-task="(id: string) => taskMetaStore.archiveTask(id)"
      @pick-workspace="handlePickWorkspace"
      @context-menu="(id: string, event: MouseEvent) => handleContextMenu(id, event)"
    />

    <div class="resize-handle" v-if="!sidebarCollapsed" @mousedown="startResize('sidebar', $event)" />
    <div class="sidebar-toggle sidebar-toggle-left" @click="sidebarCollapsed = !sidebarCollapsed">
      {{ sidebarCollapsed ? '>' : '<' }}
    </div>

    <main class="main-area">
      <StatusBar />
      <div class="main-content">
        <ChatPanelV3 />
        <CodeEditor
          v-if="projectStore.selectedFile"
          :file-path="projectStore.selectedFile"
          :content="projectStore.fileContent[projectStore.selectedFile] || ''"
          @close="projectStore.selectedFile = null"
          @save="(p: string, c: string) => projectStore.saveFileContent(p, c)"
        />
      </div>
    </main>

    <div class="resize-handle" v-if="!rightCollapsed" @mousedown="startResize('right', $event)" />
    <div class="sidebar-toggle sidebar-toggle-right" @click="rightCollapsed = !rightCollapsed">
      {{ rightCollapsed ? '<' : '>' }}
    </div>

    <RightPanelV3
      :width="rightWidth"
      :collapsed="rightCollapsed"
    />

    <SettingsPanel v-if="settingsStore.isOpen" @close="settingsStore.closeSettings" />
    <CreateTaskModal :visible="createModalVisible" @close="createModalVisible = false" @created="handleCreated" />

    <ContextMenu ref="ctxMenuRef" :items="ctxItems" @select="handleCtxSelect" />
  </div>
</template>

<script setup lang="ts">
/**
 * AppV3 —— V3 终态根组件（合并 V1 会话 + V2 任务/变更/文件树的唯一树）。
 *
 * 三栏装配：左侧 SidebarV3（任务/会话/文件）、中部 ChatPanelV3 + CodeEditor、
 * 右侧 RightPanelV3（任务拆分/变更记录/通知）；托管设置面板、新建任务弹窗与
 * 任务右键菜单。启动即初始化 Agent、加载设置与会话、清理无效任务。
 */
import { ref, computed, watch, onMounted, onUnmounted } from "vue";
import SidebarV3 from "./components/SidebarV3.vue";
import ChatPanelV3 from "./components/ChatPanelV3.vue";
import RightPanelV3 from "./components/RightPanelV3.vue";
import CodeEditor from "./components/CodeEditor.vue";
import SettingsPanel from "./components/SettingsPanel.vue";
import CreateTaskModal from "./components/CreateTaskModal.vue";
import ContextMenu, { type ContextMenuItem } from "./components/ContextMenu.vue";
import StatusBar from "./components/StatusBar.vue";
import { useChatStore } from "./stores/chat";
import { useSettingsStore } from "./stores/settings";
import { useProjectStore } from "./stores/project";
import { useTaskMetaStore, type TaskMeta } from "./stores/taskMeta";
import { useSessionStore } from "./stores/session";
import { useAgent } from "./composables/useAgent";
import { cleanupInvalidTasks } from "./composables/useTaskMigration";

interface TaskGroup {
  key: string;
  label: string;
  items: { id: string; name: string; pinned: boolean; groupId?: string; status?: string }[];
}

const chatStore = useChatStore();
const settingsStore = useSettingsStore();
const projectStore = useProjectStore();
const taskMetaStore = useTaskMetaStore();
const sessionStore = useSessionStore();
const agent = useAgent();

const createModalVisible = ref(false);
const selectedTaskId = ref<string>();
const ctxMenuRef = ref<InstanceType<typeof ContextMenu>>();
const ctxTargetId = ref<string>();

const ctxItems: ContextMenuItem[] = [
  { id: "rename", label: "重命名", icon: "✎" },
  { id: "pin", label: "置顶", icon: "📌" },
  { id: "remark", label: "备注", icon: "📝" },
  { id: "group", label: "分组", icon: "📁", children: [{ id: "group-new", label: "新建分组" }] },
  { id: "export", label: "导出对话记录", icon: "↓" },
  { id: "archive", label: "归档", icon: "🗄", danger: true },
];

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
  return { id: t.id, name: t.name, pinned: t.pinned, groupId: t.groupId, status: t.status };
}

const sidebarWidth = ref(loadWidth("sidebar-width-v3", 280));
const rightWidth = ref(loadWidth("right-width-v3", 340));
const sidebarCollapsed = ref(localStorage.getItem("sidebar-collapsed-v3") === "true");
const rightCollapsed = ref(localStorage.getItem("right-collapsed-v3") === "true");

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
  if (resizing === "sidebar") localStorage.setItem("sidebar-width-v3", String(sidebarWidth.value));
  else if (resizing === "right") localStorage.setItem("right-width-v3", String(rightWidth.value));
  resizing = null;
  document.removeEventListener("mousemove", onResize);
  document.removeEventListener("mouseup", stopResize);
  document.body.style.cursor = "";
  document.body.style.userSelect = "";
}

watch(sidebarCollapsed, (v) => localStorage.setItem("sidebar-collapsed-v3", String(v)));
watch(rightCollapsed, (v) => localStorage.setItem("right-collapsed-v3", String(v)));

/** 选中任务：高亮并切换到该任务绑定的会话 */
async function handleSelectTask(id: string) {
  selectedTaskId.value = id;
  const task = taskMetaStore.getTask(id);
  if (task?.sessionId && task.sessionId !== sessionStore.activeSessionId) {
    await sessionStore.switchSession(task.sessionId);
  }
}

/** 新建任务弹窗确认：切换到新会话并选中新任务 */
async function handleCreated(result: { taskId: string; sessionId: string }) {
  await sessionStore.switchSession(result.sessionId);
  selectedTaskId.value = result.taskId;
}

function handleRenameTask(id: string) {
  const name = prompt("重命名任务");
  if (name) taskMetaStore.renameTask(id, name);
}

/** D21 备注编辑：编辑任务的 description 字段（与 rename/group 保持 prompt 风格一致） */
function handleRemarkTask(id: string) {
  const task = taskMetaStore.getTask(id);
  if (!task) return;
  const desc = prompt("编辑任务备注", task.description || "");
  if (desc !== null) taskMetaStore.updateTask(id, { description: desc });
}

function handleGroupTask(id: string, _groupId?: string) {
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

function handlePickWorkspace() {
  projectStore.loadFileTree();
}

/** 任务右键：记录目标并以坐标弹出菜单 */
function handleContextMenu(id: string, event: MouseEvent) {
  ctxTargetId.value = id;
  ctxMenuRef.value?.open(event.clientX, event.clientY);
}

/** 右键菜单选择映射到具体动作 */
function handleCtxSelect(id: string) {
  const tid = ctxTargetId.value;
  if (!tid) return;
  switch (id) {
    case "rename": handleRenameTask(tid); break;
    case "pin": taskMetaStore.pinTask(tid); break;
    case "remark": handleRemarkTask(tid); break;
    case "group-new": handleGroupTask(tid); break;
    case "export": handleExportTask(tid); break;
    case "archive": taskMetaStore.archiveTask(tid); break;
  }
}

onMounted(async () => {
  agent.initialize();
  settingsStore.initTheme();
  await settingsStore.loadFromServer();
  await sessionStore.loadSessions();
  // 清理刷新后残留的无效任务（D3 / D17）
  cleanupInvalidTasks();
});

onUnmounted(() => {
  document.removeEventListener("mousemove", onResize);
  document.removeEventListener("mouseup", stopResize);
});
</script>

<style scoped>
.app-v3-container {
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
.main-content > .code-editor-panel {
  width: 46%;
  min-width: 360px;
  max-width: 720px;
  flex-shrink: 0;
  border-left: 1px solid var(--border);
  background: var(--bg-secondary);
}
</style>
