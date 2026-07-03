<template>
  <div class="app-container">
    <aside class="sidebar" :style="{ width: sidebarCollapsed ? '0px' : sidebarWidth + 'px', minWidth: sidebarCollapsed ? '0' : '200px' }">
      <div v-show="!sidebarCollapsed" class="sidebar-inner">
        <div class="sidebar-header">
          <h2 class="app-title">任务处理</h2>
          <span class="version">v0.1.0</span>
        </div>
        <FileTree />
        <TaskPanel />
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

    <aside class="right-panel" :style="{ width: rightCollapsed ? '0px' : rightWidth + 'px', minWidth: rightCollapsed ? '0' : '200px' }">
      <div v-show="!rightCollapsed" class="right-panel-inner">
        <div class="right-panel-header">预览</div>
        <FilePreviewPanel ref="previewPanelRef" />
      </div>
    </aside>

    <SettingsPanel
      v-if="settingsStore.isOpen"
      @close="settingsStore.closeSettings"
    />
  </div>
</template>

<script setup lang="ts">
import { ref, watch, onMounted, onUnmounted } from "vue";
import ChatPanel from "./components/ChatPanel.vue";
import FileTree from "./components/FileTree.vue";
import CodeEditor from "./components/CodeEditor.vue";
import SettingsPanel from "./components/SettingsPanel.vue";
import StatusBar from "./components/StatusBar.vue";
import TaskPanel from "./components/TaskPanel.vue";
import FilePreviewPanel from "./components/FilePreviewPanel.vue";
import { useSettingsStore } from "./stores/settings";
import { useProjectStore } from "./stores/project";

const settingsStore = useSettingsStore();
const projectStore = useProjectStore();
const previewPanelRef = ref<InstanceType<typeof FilePreviewPanel>>();

const sidebarWidth = ref(loadWidth("sidebar-width", 260));
const rightWidth = ref(loadWidth("right-width", 320));
const sidebarCollapsed = ref(localStorage.getItem("sidebar-collapsed") === "true");
const rightCollapsed = ref(localStorage.getItem("right-collapsed") === "true");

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

watch(() => projectStore.selectedFile, (fp) => {
  if (fp && previewPanelRef.value) {
    previewPanelRef.value.openFile(fp);
  }
});

onMounted(async () => {
  settingsStore.initTheme();
  await settingsStore.loadFromServer();
});

onUnmounted(() => {
  document.removeEventListener("mousemove", onResize);
  document.removeEventListener("mouseup", stopResize);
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
</style>
