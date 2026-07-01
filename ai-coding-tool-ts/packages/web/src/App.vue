<template>
  <div class="app-container">
    <aside class="sidebar">
      <div class="sidebar-header">
        <h2 class="app-title">AI 编程助手</h2>
        <span class="version">v0.1.0</span>
      </div>
      <FileTree />
      <SessionList />
    </aside>
    <main class="main-area">
      <StatusBar />
      <div class="main-content">
        <ChatPanel ref="chatPanelRef" />
        <CodeEditor
          v-if="projectStore.selectedFile"
          :file-path="projectStore.selectedFile"
          :content="projectStore.fileContent[projectStore.selectedFile] || ''"
          @close="projectStore.selectedFile = null"
        />
      </div>
    </main>
    <aside class="right-panel">
      <div class="right-tabs">
        <button
          class="right-tab"
          :class="{ active: rightTab === 'task' }"
          @click="rightTab = 'task'"
        >任务</button>
        <button
          class="right-tab"
          :class="{ active: rightTab === 'preview' }"
          @click="rightTab = 'preview'"
        >预览</button>
      </div>
      <TaskPanel v-show="rightTab === 'task'" />
      <FilePreviewPanel v-show="rightTab === 'preview'" ref="previewPanelRef" />
    </aside>
    <SettingsPanel
      v-if="settingsStore.isOpen"
      @close="settingsStore.closeSettings"
    />
  </div>
</template>

<script setup lang="ts">
import { ref, watch } from "vue";
import ChatPanel from "./components/ChatPanel.vue";
import FileTree from "./components/FileTree.vue";
import CodeEditor from "./components/CodeEditor.vue";
import SettingsPanel from "./components/SettingsPanel.vue";
import StatusBar from "./components/StatusBar.vue";
import SessionList from "./components/SessionList.vue";
import TaskPanel from "./components/TaskPanel.vue";
import FilePreviewPanel from "./components/FilePreviewPanel.vue";
import { useSettingsStore } from "./stores/settings";
import { useProjectStore } from "./stores/project";

const settingsStore = useSettingsStore();
const projectStore = useProjectStore();
const chatPanelRef = ref();
const previewPanelRef = ref<InstanceType<typeof FilePreviewPanel>>();
const rightTab = ref<"task" | "preview">("task");

watch(() => projectStore.selectedFile, (fp) => {
  if (fp && previewPanelRef.value) {
    previewPanelRef.value.openFile(fp);
    rightTab.value = "preview";
  }
});
</script>

<style scoped>
.app-container {
  display: flex;
  height: 100vh;
  overflow: hidden;
  background: var(--bg-primary);
  color: var(--text-primary);
}

.sidebar {
  width: 260px;
  min-width: 260px;
  display: flex;
  flex-direction: column;
  border-right: 1px solid var(--border);
  background: var(--bg-secondary);
  overflow: hidden;
}

.sidebar-header {
  padding: 16px;
  border-bottom: 1px solid var(--border);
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

.main-area {
  flex: 1;
  display: flex;
  flex-direction: column;
  overflow: hidden;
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
  width: 320px;
  min-width: 320px;
  display: flex;
  flex-direction: column;
  border-left: 1px solid var(--border);
  background: var(--bg-secondary);
  overflow: hidden;
}

.right-tabs {
  display: flex;
  border-bottom: 1px solid var(--border);
}

.right-tab {
  flex: 1;
  padding: 8px 0;
  font-size: 12px;
  color: var(--text-muted);
  background: none;
  border: none;
  cursor: pointer;
  text-align: center;
  border-bottom: 2px solid transparent;
}

.right-tab.active {
  color: var(--text-primary);
  border-bottom-color: var(--accent);
}

.right-tab:hover {
  color: var(--text-primary);
}
</style>