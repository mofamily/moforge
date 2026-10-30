<template>
  <div class="app-v3-container">
    <SidebarV3
      :width="sidebarWidth"
      :collapsed="sidebarCollapsed"
      @new-task="createModalVisible = true"
      @request-picker="workspacePickerOpen = true"
    />

    <div class="resize-handle" v-if="!sidebarCollapsed" @mousedown="startResize('sidebar', $event)" />

    <main class="main-area">
      <!-- 面板收起/展开按钮改置于顶部状态栏左右两端（show-panel-toggles），
           避免悬浮胶囊遮挡内容、且侧栏收起后仍可用 -->
      <StatusBar
        show-panel-toggles
        :sidebar-collapsed="sidebarCollapsed"
        :right-collapsed="rightCollapsed"
        @toggle-sidebar="sidebarCollapsed = !sidebarCollapsed"
        @toggle-right="rightCollapsed = !rightCollapsed"
      />
      <div class="main-content">
        <ChatPanelV3 />
      </div>
      <LogPanel />
    </main>

    <div class="resize-handle" v-if="!rightCollapsed" @mousedown="startResize('right', $event)" />

    <RightPanelV3
      :width="rightWidth"
      :collapsed="rightCollapsed"
    />

    <SettingsPanel v-if="settingsStore.isOpen" @close="settingsStore.closeSettings" />
    <CreateTaskModal :visible="createModalVisible" @close="createModalVisible = false" @created="handleCreated" />
    <FilePreviewModal
      :visible="!!projectStore.selectedFile"
      :file-path="projectStore.selectedFile || ''"
      @close="projectStore.selectedFile = null"
      @minimize="minimizePreview"
    />
    <!-- #141：最小化的文件预览悬浮条（左下角，点击恢复） -->
    <PreviewMinimizedBar
      :files="minimizedPreviews"
      @restore="restorePreview"
      @close="closeMinimized"
    />    <!-- 工作目录选择器：仅在「发送消息时当前会话尚未绑定目录」等场景按需弹出（ChatPanelV3 内触发），
         初始化页面不再强制弹窗；目录正常由「会话」绑定或「新任务」时选定。
         避免之前硬编码 /workspace（本机不存在的容器路径）作为占位符导致所有文件读取打空。 -->
    <WorkspacePicker
      v-model:visible="workspacePickerOpen"
      :default-path="projectStore.defaultWorkspace || projectStore.rootPath"
      @confirm="handleWorkspaceConfirm"
      @useDefault="handleWorkspaceUseDefault"
    />

    <ContextMenu ref="ctxMenuRef" :items="ctxItems" @select="handleCtxSelect" />

    <!-- 全局 HITL 区（§4.6/§4.8.2）：run() 直接模式无 plan → 无步骤卡挂载点，此处兜底渲染全局中断卡；
         仅当中断无 stepId 时显示，避免与步骤内 InterruptCard 重复；并附「信任管理」入口 -->
    <GlobalHitlArea />
  </div>
</template>

<script setup lang="ts">
/**
 * AppV3 —— V3 终态根组件（合并 V1 会话 + V2 任务/变更/文件树的唯一树）。
 *
 * 三栏装配：左侧 SidebarV3（任务/会话/文件）、中部 ChatPanelV3（文件查看走 FilePreviewModal 弹窗）、
 * 右侧 RightPanelV3（任务拆分/变更记录/通知）；托管设置面板、新建任务弹窗与
 * 任务右键菜单。启动即初始化 Agent、加载设置与会话、清理无效任务。
 */
import { ref, computed, watch, onMounted, onUnmounted, provide } from "vue";
import { ElMessage, ElMessageBox } from "element-plus";
import SidebarV3 from "./components/SidebarV3.vue";
import ChatPanelV3 from "./components/ChatPanelV3.vue";
import RightPanelV3 from "./components/RightPanelV3.vue";
import FilePreviewModal from "./components/FilePreviewModal.vue";
import PreviewMinimizedBar from "./components/PreviewMinimizedBar.vue";
import SettingsPanel from "./components/SettingsPanel.vue";
import CreateTaskModal from "./components/CreateTaskModal.vue";
import ContextMenu, { type ContextMenuItem } from "./components/ContextMenu.vue";
import WorkspacePicker from "./components/WorkspacePicker.vue";
import StatusBar from "./components/StatusBar.vue";
import LogPanel from "./components/LogPanel.vue";
import { useChatStore } from "./stores/chat";
import { useSettingsStore } from "./stores/settings";
import { useProjectStore } from "./stores/project";
import { useTaskMetaStore, type TaskMeta } from "./stores/taskMeta";
import { useSessionStore } from "./stores/session";
import { useAgent } from "./composables/useAgent";
import GlobalHitlArea from "./components/GlobalHitlArea.vue";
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

// M1 去重：V3 终态下中断卡由对话区（ChatPanelV3，问题3/§4.3）唯一内联渲染，
// 通知后代组件（TaskStepNode / GlobalHitlArea）不再重复挂卡。
provide("hitlInlineInChat", true);

const createModalVisible = ref(false);
const workspacePickerOpen = ref(false);
/** #141：最小化的文件预览栈（左下角悬浮条展示；点击恢复/× 关闭） */
const minimizedPreviews = ref<string[]>([]);
/** #141：最小化当前预览（弹窗关闭，文件进入悬浮条；同文件去重） */
function minimizePreview() {
  const f = projectStore.selectedFile;
  if (!f) return;
  if (!minimizedPreviews.value.includes(f)) minimizedPreviews.value.push(f);
  projectStore.selectedFile = null;
}
/** #141：从悬浮条恢复预览 */
function restorePreview(f: string) {
  minimizedPreviews.value = minimizedPreviews.value.filter((x) => x !== f);
  projectStore.selectedFile = f;
}
/** #141：从悬浮条直接关闭（不恢复） */
function closeMinimized(f: string) {
  minimizedPreviews.value = minimizedPreviews.value.filter((x) => x !== f);
} // 工作目录选择器（强制弹，禁 /workspace 兜底）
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
  // 同步展示的工作区路径与文件树，确保界面与新建时选择的工作目录一致
  projectStore.loadProjectInfo(result.sessionId);
  projectStore.loadFileTree();
}

async function handleRenameTask(id: string) {
  try {
    const { value } = await ElMessageBox.prompt("请输入新的任务名称", "重命名任务", {
      confirmButtonText: "确定",
      cancelButtonText: "取消",
    });
    if (value.trim()) taskMetaStore.renameTask(id, value.trim());
  } catch {
    // 用户取消
  }
}

/** D21 备注编辑：编辑任务的 description 字段（与 rename/group 保持弹窗风格一致） */
async function handleRemarkTask(id: string) {
  const task = taskMetaStore.getTask(id);
  if (!task) return;
  try {
    const { value } = await ElMessageBox.prompt("请输入任务备注（留空即清空）", "编辑任务备注", {
      confirmButtonText: "确定",
      cancelButtonText: "取消",
      inputValue: task.description || "",
    });
    taskMetaStore.updateTask(id, { description: value });
  } catch {
    // 用户取消
  }
}

async function handleGroupTask(id: string, _groupId?: string) {
  try {
    const { value } = await ElMessageBox.prompt("请输入新的分组名称", "新建分组", {
      confirmButtonText: "确定",
      cancelButtonText: "取消",
    });
    if (value.trim()) taskMetaStore.groupTask(id, value.trim());
  } catch {
    // 用户取消
  }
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

/** 工作目录选择器：用户手动确认路径 → 切/建会话并加载。弹窗由子组件 emit update:visible 自动关闭。 */
function handleWorkspaceConfirm(path: string) {
  if (!path.trim()) return;
  projectStore.setWorkspace(path.trim());
}

/** 工作目录选择器：用户一键使用默认目录 → def 存在才写，否则提示手动输入。 */
function handleWorkspaceUseDefault() {
  const def = projectStore.defaultWorkspace || projectStore.rootPath;
  if (!def) {
    ElMessage.warning("未获取到默认工作目录，请在输入框中手动填写本机路径");
    return;
  }
  projectStore.setWorkspace(def);
}

onMounted(async () => {
  agent.initialize();
  settingsStore.initTheme();
  await settingsStore.loadFromServer();
  await sessionStore.loadSessions();
  // V3 初始化页：启动时不自动切换到首个会话，也不自动弹工作目录选择器。
  // 默认显示中部初始化/欢迎页；用户点击现有会话、新建任务或发送消息时再做选择。
  // 仅预加载本机真实默认目录作为后续选择器的默认值。
  await projectStore.fetchDefaultWorkspace();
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
