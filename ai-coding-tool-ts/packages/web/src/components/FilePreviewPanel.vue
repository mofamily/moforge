<template>
  <div class="file-preview-panel">
    <div class="fpp-header">
      <span class="fpp-title">文件预览</span>
    </div>
    <div class="fpp-tabs" v-if="openFiles.length > 0">
      <div
        v-for="f in openFiles"
        :key="f.path"
        class="fpp-tab"
        :class="{ active: f.path === activeFilePath }"
        @click="selectTab(f.path)"
      >
        <span class="fpp-tab-name">{{ f.name }}</span>
        <button class="fpp-tab-close" @click.stop="closeTab(f.path)">&times;</button>
      </div>
    </div>
    <div class="fpp-content">
      <div v-if="openFiles.length === 0" class="fpp-empty">
        <p>点击文件树中的文件可在此预览</p>
      </div>
      <div v-else class="fpp-editor">
        <div v-if="isLoading" class="fpp-loading">
          <p>加载中...</p>
        </div>
        <pre v-else class="fpp-code"><code>{{ activeContent || '(空文件)' }}</code></pre>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed } from "vue";
import { useProjectStore } from "../stores/project";

const projectStore = useProjectStore();

interface OpenFile {
  path: string;
  name: string;
}

const openFiles = ref<OpenFile[]>([]);
const activeFilePath = ref<string | null>(null);

const activeContent = computed(() => {
  if (!activeFilePath.value) return "";
  const content = projectStore.fileContent[activeFilePath.value];
  return content !== undefined ? content : "";
});

const isLoading = computed(() => {
  if (!activeFilePath.value || openFiles.value.length === 0) return false;
  return projectStore.fileContent[activeFilePath.value] === undefined;
});

function openFile(filePath: string) {
  if (!openFiles.value.find((f) => f.path === filePath)) {
    const name = filePath.split("/").pop() || filePath;
    openFiles.value.push({ path: filePath, name });
  }
  activeFilePath.value = filePath;
  projectStore.loadFileContent(filePath);
}

function closeTab(filePath: string) {
  openFiles.value = openFiles.value.filter((f) => f.path !== filePath);
  if (activeFilePath.value === filePath) {
    activeFilePath.value = openFiles.value[openFiles.value.length - 1]?.path || null;
  }
}

function selectTab(filePath: string) {
  activeFilePath.value = filePath;
  projectStore.loadFileContent(filePath);
}

defineExpose({ openFile });
</script>

<style scoped>
.file-preview-panel {
  flex: 1;
  overflow: hidden;
  display: flex;
  flex-direction: column;
}

.fpp-header {
  padding: 10px 16px;
  border-bottom: 1px solid var(--border);
}

.fpp-title {
  font-size: 12px;
  font-weight: 600;
  color: var(--text-muted);
  text-transform: uppercase;
  letter-spacing: 0.5px;
}

.fpp-tabs {
  display: flex;
  overflow-x: auto;
  border-bottom: 1px solid var(--border);
  background: var(--bg-tertiary);
}

.fpp-tab {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 6px 12px;
  font-size: 12px;
  color: var(--text-muted);
  cursor: pointer;
  border-right: 1px solid var(--border);
  white-space: nowrap;
  min-width: 0;
}

.fpp-tab.active {
  color: var(--text-primary);
  background: var(--bg-secondary);
  border-bottom: 2px solid var(--accent);
}

.fpp-tab:hover {
  background: var(--bg-secondary);
}

.fpp-tab-name {
  overflow: hidden;
  text-overflow: ellipsis;
  max-width: 120px;
}

.fpp-tab-close {
  background: none;
  border: none;
  color: var(--text-muted);
  font-size: 14px;
  cursor: pointer;
  padding: 0 2px;
  line-height: 1;
}

.fpp-tab-close:hover {
  color: var(--accent);
}

.fpp-content {
  flex: 1;
  overflow: hidden;
}

.fpp-empty {
  padding: 24px 16px;
  text-align: center;
}

.fpp-empty p {
  font-size: 13px;
  color: var(--text-muted);
}

.fpp-editor {
  height: 100%;
  overflow: auto;
}

.fpp-loading {
  padding: 24px 16px;
  text-align: center;
}

.fpp-loading p {
  font-size: 13px;
  color: var(--text-muted);
}

.fpp-code {
  padding: 16px;
  font-size: 12px;
  line-height: 1.6;
  font-family: var(--font-mono);
  color: var(--text-primary);
  white-space: pre-wrap;
  word-break: break-all;
  margin: 0;
  min-height: 100%;
}
</style>
