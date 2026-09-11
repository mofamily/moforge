<template>
  <AppV2 v-if="settingsStore.uiVersion === 'v2'" />
  <div v-else class="app-container">
    <aside class="sidebar" :style="{ width: sidebarCollapsed ? '0px' : sidebarWidth + 'px', minWidth: sidebarCollapsed ? '0' : '200px' }">
      <div v-show="!sidebarCollapsed" class="sidebar-inner">
        <div class="sidebar-header">
          <h2 class="app-title">工作空间</h2>
        </div>
        <div class="sidebar-section" :class="{ 'section-collapsed': wsCollapsed }" :style="wsSectionStyle">
          <div class="section-header" @click="wsCollapsed = !wsCollapsed">
            <span class="section-label">工作空间</span>
            <span class="section-toggle">{{ wsCollapsed ? '&#x25B6;' : '&#x25BC;' }}</span>
          </div>
          <div v-show="!wsCollapsed" class="section-body">
            <WorkspaceList />
          </div>
        </div>
        <div class="section-drag-handle" @mousedown="startSectionResize($event)" v-if="!wsCollapsed" />
        <div class="sidebar-section" :class="{ 'section-collapsed': ftCollapsed }" style="flex:1; min-height:0">
          <div class="section-header" @click="ftCollapsed = !ftCollapsed">
            <span class="section-label">项目文件</span>
            <span class="section-toggle">{{ ftCollapsed ? '&#x25B6;' : '&#x25BC;' }}</span>
          </div>
          <div v-show="!ftCollapsed" class="section-body">
            <FileTree />
          </div>
        </div>
      </div>
    </aside>

    <div class="resize-handle" v-if="!sidebarCollapsed" @mousedown="startResize('sidebar', $event)" />
    <div class="sidebar-toggle sidebar-toggle-left" @click="sidebarCollapsed = !sidebarCollapsed">
      {{ sidebarCollapsed ? '>' : '<' }}
    </div>

    <main class="main-area">
      <StatusBar />
      <div class="main-content">
        <ChatPanel />
      </div>
    </main>

    <Teleport to="body">
      <div
        v-if="projectStore.selectedFile"
        class="file-preview-overlay"
        @click.self="projectStore.selectedFile = null"
      >
        <div
          class="file-preview-modal"
          :style="{ left: modalPos.x + 'px', top: modalPos.y + 'px', width: modalSize.w + 'px', height: modalSize.h + 'px' }"
        >
          <div class="fpm-header" @mousedown="startModalDrag">
            <span class="fpm-title">{{ getFileName(projectStore.selectedFile) }}</span>
            <div class="fpm-actions">
              <template v-if="!codeEditing">
                <button class="fpm-btn fpm-btn-edit" @click.stop="startCodeEdit">Edit</button>
              </template>
              <template v-else>
                <button class="fpm-btn fpm-btn-save" @click.stop="saveCodeEdit">Save</button>
                <button class="fpm-btn fpm-btn-cancel" @click.stop="cancelCodeEdit">Cancel</button>
              </template>
            </div>
            <button class="fpm-close" @click="projectStore.selectedFile = null">X</button>
          </div>
          <CodeEditor
            ref="codeEditorRef"
            compact
            :file-path="projectStore.selectedFile"
            :content="projectStore.fileContent[projectStore.selectedFile] || ''"
            @close="projectStore.selectedFile = null"
            @save="handleFileSave"
          />
          <div class="fpm-resize-handle" @mousedown="startModalResize" />
        </div>
      </div>
    </Teleport>

    <div class="resize-handle" v-if="!rightCollapsed" @mousedown="startResize('right', $event)" />
    <div class="sidebar-toggle sidebar-toggle-right" @click="rightCollapsed = !rightCollapsed">
      {{ rightCollapsed ? '<' : '>' }}
    </div>

    <aside class="right-panel" :style="{ width: rightCollapsed ? '0px' : rightWidth + 'px', minWidth: rightCollapsed ? '0' : '200px' }">
      <div v-show="!rightCollapsed" class="right-panel-inner">
        <div class="right-panel-header">任务拆分</div>
        <TaskPanel />
      </div>
    </aside>

    <SettingsPanel
      v-if="settingsStore.isOpen"
      @close="settingsStore.closeSettings"
    />
  </div>
</template>

<script setup lang="ts">
/**
 * 应用根组件（V1 布局）。
 *
 * 职责：三栏式 IDE 风格布局 —— 左侧「工作空间 + 项目文件」侧边栏、中部聊天区、
 * 右侧「任务拆分」面板，并承载可拖拽/缩放的文件预览浮层。
 * 通过 `settingsStore.uiVersion` 在 V2 布局（<AppV2>）与自身之间切换。
 * 本组件无 props/emits，仅作为页面装配根。
 */
import { ref, watch, onMounted, onUnmounted, computed } from "vue";
import ChatPanel from "@/components/ChatPanel.vue";
import FileTree from "@/components/FileTree.vue";
import WorkspaceList from "@/components/WorkspaceList.vue";
import CodeEditor from "@/components/CodeEditor.vue";
import SettingsPanel from "@/components/SettingsPanel.vue";
import StatusBar from "@/components/StatusBar.vue";
import TaskPanel from "@/components/TaskPanel.vue";
import AppV2 from "@/versions/v2/AppV2.vue";
import { useSettingsStore } from "@/stores/settings";
import { useProjectStore } from "@/stores/project";
import { useShortcuts } from "@/composables/useShortcuts";

// 全局快捷键（§10.6）：Esc 取消 / Ctrl+. 折叠 / Ctrl+R 重放 / Ctrl+Enter 标注
useShortcuts();

const settingsStore = useSettingsStore();
const projectStore = useProjectStore();

const sidebarWidth = ref(loadWidth("sidebar-width", 260));
const rightWidth = ref(loadWidth("right-width", 320));
const sidebarCollapsed = ref(localStorage.getItem("sidebar-collapsed") === "true");
const rightCollapsed = ref(localStorage.getItem("right-collapsed") === "true");
const wsCollapsed = ref(false);
const ftCollapsed = ref(false);
const wsSectionHeight = ref(Number(localStorage.getItem("ws-section-height") || "180"));

const wsSectionStyle = computed(() => ({
  height: wsCollapsed.value ? undefined : wsSectionHeight.value + "px",
  flexShrink: 0,
}));

const modalPos = ref({ x: 100, y: 60 });
const modalSize = ref({ w: 900, h: 600 });

let resizing: string | null = null;
let resizeStartX = 0;
let resizeStartWidth = 0;

let draggingModal = false;
let dragStartX = 0;
let dragStartY = 0;
let dragStartPosX = 0;
let dragStartPosY = 0;

let resizingModal = false;
let resizeStartMX = 0;
let resizeStartMY = 0;
let resizeStartMW = 0;
let resizeStartMH = 0;

let sectionResizing = false;
let sectionResizeStartY = 0;
let sectionResizeStartHeight = 0;

function getFileName(path: string): string {
  const parts = path.replace(/\\/g, "/").split("/");
  return parts[parts.length - 1] || path;
}

const codeEditorRef = ref<InstanceType<typeof CodeEditor>>();
const codeEditing = ref(false);

function startCodeEdit() {
  codeEditing.value = true;
  codeEditorRef.value?.startEdit();
}

function saveCodeEdit() {
  codeEditing.value = false;
  codeEditorRef.value?.handleSave();
}

function cancelCodeEdit() {
  codeEditing.value = false;
  codeEditorRef.value?.cancelEdit();
}

async function handleFileSave(path: string, content: string) {
  await projectStore.saveFileContent(path, content);
}

function startModalDrag(e: MouseEvent) {
  draggingModal = true;
  dragStartX = e.clientX;
  dragStartY = e.clientY;
  dragStartPosX = modalPos.value.x;
  dragStartPosY = modalPos.value.y;
  document.addEventListener("mousemove", onModalDrag);
  document.addEventListener("mouseup", stopModalDrag);
  document.body.style.userSelect = "none";
  e.preventDefault();
}

function onModalDrag(e: MouseEvent) {
  if (!draggingModal) return;
  const maxX = window.innerWidth - 200;
  const maxY = window.innerHeight - 100;
  modalPos.value = {
    x: Math.max(0, Math.min(maxX, dragStartPosX + e.clientX - dragStartX)),
    y: Math.max(0, Math.min(maxY, dragStartPosY + e.clientY - dragStartY)),
  };
}

function stopModalDrag() {
  draggingModal = false;
  document.removeEventListener("mousemove", onModalDrag);
  document.removeEventListener("mouseup", stopModalDrag);
  document.body.style.userSelect = "";
}

function onModalKeydown(e: KeyboardEvent) {
  if (e.key === "Escape" && projectStore.selectedFile) {
    projectStore.selectedFile = null;
  }
}

function startModalResize(e: MouseEvent) {
  resizingModal = true;
  resizeStartMX = e.clientX;
  resizeStartMY = e.clientY;
  resizeStartMW = modalSize.value.w;
  resizeStartMH = modalSize.value.h;
  document.addEventListener("mousemove", onModalResize);
  document.addEventListener("mouseup", stopModalResize);
  e.preventDefault();
  e.stopPropagation();
}

function onModalResize(e: MouseEvent) {
  if (!resizingModal) return;
  const maxW = window.innerWidth - modalPos.value.x - 20;
  const maxH = window.innerHeight - modalPos.value.y - 20;
  modalSize.value = {
    w: Math.max(400, Math.min(maxW, resizeStartMW + e.clientX - resizeStartMX)),
    h: Math.max(300, Math.min(maxH, resizeStartMH + e.clientY - resizeStartMY)),
  };
}

function stopModalResize() {
  resizingModal = false;
  document.removeEventListener("mousemove", onModalResize);
  document.removeEventListener("mouseup", stopModalResize);
}

function startSectionResize(e: MouseEvent) {
  sectionResizing = true;
  sectionResizeStartY = e.clientY;
  sectionResizeStartHeight = wsSectionHeight.value;
  document.addEventListener("mousemove", onSectionResize);
  document.addEventListener("mouseup", stopSectionResize);
  document.body.style.cursor = "row-resize";
  document.body.style.userSelect = "none";
  e.preventDefault();
}

function onSectionResize(e: MouseEvent) {
  if (!sectionResizing) return;
  const delta = e.clientY - sectionResizeStartY;
  wsSectionHeight.value = Math.max(80, Math.min(400, sectionResizeStartHeight + delta));
}

function stopSectionResize() {
  sectionResizing = false;
  localStorage.setItem("ws-section-height", String(wsSectionHeight.value));
  document.removeEventListener("mousemove", onSectionResize);
  document.removeEventListener("mouseup", stopSectionResize);
  document.body.style.cursor = "";
  document.body.style.userSelect = "";
}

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
    const newWidth = Math.max(160, Math.min(500, resizeStartWidth + delta));
    sidebarWidth.value = newWidth;
    sidebarCollapsed.value = false;
  } else if (resizing === "right") {
    const newWidth = Math.max(160, Math.min(600, resizeStartWidth - delta));
    rightWidth.value = newWidth;
    rightCollapsed.value = false;
  }
}

function stopResize() {
  if (resizing === "sidebar") {
    localStorage.setItem("sidebar-width", String(sidebarWidth.value));
  } else if (resizing === "right") {
    localStorage.setItem("right-width", String(rightWidth.value));
  }
  resizing = null;
  document.removeEventListener("mousemove", onResize);
  document.removeEventListener("mouseup", stopResize);
  document.body.style.cursor = "";
  document.body.style.userSelect = "";
}

watch(sidebarCollapsed, (v) => {
  localStorage.setItem("sidebar-collapsed", String(v));
});
watch(rightCollapsed, (v) => {
  localStorage.setItem("right-collapsed", String(v));
});

watch(() => settingsStore.uiVersion, (v) => {
  document.documentElement.setAttribute("data-ui-version", v);
}, { immediate: true });

onMounted(async () => {
  settingsStore.initTheme();
  await settingsStore.loadFromServer();
  document.addEventListener("keydown", onModalKeydown);
});

onUnmounted(() => {
  document.removeEventListener("mousemove", onResize);
  document.removeEventListener("mouseup", stopResize);
  document.removeEventListener("mousemove", onSectionResize);
  document.removeEventListener("mouseup", stopSectionResize);
  document.removeEventListener("mousemove", onModalDrag);
  document.removeEventListener("mouseup", stopModalDrag);
  document.removeEventListener("mousemove", onModalResize);
  document.removeEventListener("mouseup", stopModalResize);
  document.removeEventListener("keydown", onModalKeydown);
  document.body.style.cursor = "";
  document.body.style.userSelect = "";
});
</script>

<style scoped>
.app-container {
  display: flex;
  height: 100vh;
  overflow: hidden;
  background: var(--bg-primary);
  color: var(--text-primary);
  position: relative;
}

.sidebar {
  min-width: 260px;
  display: flex;
  flex-direction: column;
  border-right: 1px solid var(--border);
  background: var(--bg-secondary);
  overflow: hidden;
  transition: width 0.05s;
  flex-shrink: 0;
}

.sidebar-inner {
  display: flex;
  flex-direction: column;
  height: 100%;
  overflow: hidden;
  width: 100%;
}

.sidebar-header {
  padding: 16px;
  border-bottom: 1px solid var(--border);
  flex-shrink: 0;
}

.app-title {
  font-size: 16px;
  font-weight: 600;
  margin: 0;
  color: var(--text-primary);
}

.version {
  font-size: 11px;
  color: var(--text-muted);
}

.sidebar-section {
  display: flex;
  flex-direction: column;
  overflow: hidden;
  border-top: 1px solid var(--border);
}

.sidebar-section.section-collapsed {
  flex-shrink: 0;
}

.section-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 6px 12px;
  background: var(--bg-tertiary);
  cursor: pointer;
  user-select: none;
  flex-shrink: 0;
}

.section-header:hover {
  background: var(--bg-input);
}

.section-label {
  font-size: 11px;
  font-weight: 600;
  text-transform: uppercase;
  color: var(--text-muted);
  letter-spacing: .5px;
}

.section-toggle {
  font-size: 10px;
  color: var(--text-muted);
}

.section-body {
  flex: 1;
  overflow: hidden;
  min-height: 0;
}

.section-drag-handle {
  height: 4px;
  cursor: row-resize;
  background: transparent;
  flex-shrink: 0;
  transition: background .15s;
}

.section-drag-handle:hover {
  background: var(--accent);
  opacity: .6;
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

.sidebar-toggle-left {
  left: 0;
}

.sidebar-toggle-right {
  right: 0;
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

.main-content > .chat-panel {
  flex: 1;
  min-width: 300px;
}

.right-panel {
  min-width: 320px;
  display: flex;
  flex-direction: column;
  border-left: 1px solid var(--border);
  background: var(--bg-secondary);
  overflow: hidden;
  transition: width 0.05s;
  flex-shrink: 0;
}

.right-panel-inner {
  display: flex;
  flex-direction: column;
  height: 100%;
  overflow: hidden;
  width: 100%;
}

.right-panel-header {
  padding: 12px 16px;
  font-size: 13px;
  font-weight: 600;
  color: var(--text-primary);
  border-bottom: 1px solid var(--border);
  flex-shrink: 0;
}

.file-preview-overlay {
  position: fixed;
  inset: 0;
  background: rgba(0, 0, 0, 0.4);
  z-index: 1000;
}

.file-preview-modal {
  position: fixed;
  display: flex;
  flex-direction: column;
  background: var(--bg-primary);
  border: 1px solid var(--border);
  border-radius: 8px;
  box-shadow: 0 8px 32px rgba(0, 0, 0, 0.4);
  overflow: hidden;
  min-width: 400px;
  min-height: 300px;
}

.fpm-header {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 12px;
  background: var(--bg-secondary);
  border-bottom: 1px solid var(--border);
  cursor: move;
  user-select: none;
  flex-shrink: 0;
}

.fpm-title {
  font-size: 13px;
  font-weight: 500;
  color: var(--text-primary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  flex-shrink: 1;
  min-width: 0;
}

.fpm-actions {
  display: flex;
  gap: 4px;
  margin-left: auto;
  flex-shrink: 0;
}

.fpm-btn {
  padding: 2px 10px;
  border: 1px solid var(--border);
  border-radius: 3px;
  font-size: 12px;
  cursor: pointer;
  background: var(--bg-input);
  color: var(--text-primary);
}

.fpm-btn:hover {
  background: var(--bg-secondary);
}

.fpm-btn-edit {
  border-color: var(--accent);
  color: var(--accent);
}

.fpm-btn-save {
  border-color: #4caf50;
  color: #4caf50;
}

.fpm-btn-cancel {
  border-color: #ef5350;
  color: #ef5350;
}

.fpm-close {
  background: none;
  border: none;
  color: var(--text-muted);
  cursor: pointer;
  font-size: 14px;
  padding: 2px 6px;
  border-radius: 3px;
  flex-shrink: 0;
}

.fpm-close:hover {
  background: var(--bg-input);
  color: var(--text-primary);
}

.fpm-resize-handle {
  position: absolute;
  right: 0;
  bottom: 0;
  width: 16px;
  height: 16px;
  cursor: nwse-resize;
}
</style>
