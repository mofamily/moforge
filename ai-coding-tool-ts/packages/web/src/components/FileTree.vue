<template>
  <div class="file-tree">
    <div class="ft-header">
      <span class="ft-title">项目文件</span>
      <button class="ft-refresh" title="刷新" @click="refreshFiles">刷新</button>
    </div>

    <div class="ft-workspace-display" v-if="projectStore.rootPath">
      <span class="ft-workspace-path">{{ projectStore.rootPath }}</span>
    </div>

    <div class="ft-list">
      <div v-if="!projectStore.rootPath" class="ft-empty">
        <p>请先选择工作空间</p>
      </div>
      <div v-else-if="projectStore.files.length === 0" class="ft-empty">
        <p>该工作空间下暂无项目文件</p>
      </div>
      <FileTreeNode
        v-for="file in projectStore.fileTree"
        :key="file.path"
        :file="file"
        :depth="0"
      />
    </div>
  </div>
</template>

<script setup lang="ts">
import { onMounted } from "vue";
import { useProjectStore } from "../stores/project";
import { useSessionStore } from "../stores/session";
import FileTreeNode from "./FileTreeNode.vue";

const projectStore = useProjectStore();
const sessionStore = useSessionStore();

function refreshFiles() {
  projectStore.loadFileTree();
}

onMounted(() => {
  const sid = sessionStore.activeSessionId;
  projectStore.loadProjectInfo(sid || undefined).then(() => {
    if (projectStore.rootPath) {
      projectStore.loadFileTree();
    }
  });
});
</script>

<style scoped>
.file-tree {
  flex: 1;
  overflow: hidden;
  display: flex;
  flex-direction: column;
  border-bottom: 1px solid var(--border);
}

.ft-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 10px 16px;
}

.ft-title {
  font-size: 12px;
  font-weight: 600;
  color: var(--text-muted);
  text-transform: uppercase;
  letter-spacing: 0.5px;
}

.ft-refresh {
  background: none;
  border: 1px solid var(--border);
  color: var(--text-muted);
  font-size: 11px;
  padding: 4px 8px;
  border-radius: 4px;
  cursor: pointer;
}

.ft-refresh:hover {
  background: var(--bg-input);
  color: var(--text-primary);
}

.ft-workspace-display {
  padding: 0 12px 8px;
}

.ft-workspace-path {
  display: block;
  padding: 6px 10px;
  background: var(--bg-input);
  border: 1px solid var(--border);
  border-radius: var(--radius);
  color: var(--text-primary);
  font-size: 12px;
  font-family: var(--font-sans);
  word-break: break-all;
}

.ft-list {
  flex: 1;
  overflow-y: auto;
  padding: 0 8px;
}

.ft-empty {
  padding: 24px 12px;
  text-align: center;
}

.ft-empty p {
  font-size: 13px;
  color: var(--text-muted);
  margin-bottom: 12px;
}
</style>
