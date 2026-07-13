<template>
  <div class="file-tree">
    <div class="ft-header">
      <span class="ft-title">项目文件</span>
      <button class="ft-refresh" title="刷新" @click="refreshFiles">R</button>
    </div>
    <div class="ft-list">
      <div v-if="projectStore.files.length === 0" class="ft-empty">
        <p>暂无项目文件</p>
        <button class="ft-open-btn" @click="openProject">打开项目</button>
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
import { useProjectStore } from "../stores/project";
import FileTreeNode from "./FileTreeNode.vue";
import { open } from "@tauri-apps/plugin-dialog";

const projectStore = useProjectStore();

// 触发后端重新扫描项目文件（Agent Core 侧的文件树刷新）
async function refreshFiles() {
  await projectStore.loadFileTree();
}

// 用 Tauri 原生对话框选择项目目录
async function openProject() {
  try {
    const selected = await open({ directory: true, multiple: false });
    if (selected && typeof selected === "string") {
      const name = selected.split(/[\\/]/).filter(Boolean).pop() || selected;
      projectStore.setProject(selected, name, "unknown");
      await projectStore.loadFileTree();
    }
  } catch (e) {
    console.error("打开项目失败:", e);
  }
}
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
  width: 22px;
  height: 22px;
  border-radius: 4px;
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
}

.ft-refresh:hover {
  background: var(--bg-input);
  color: var(--text-primary);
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

.ft-open-btn {
  background: var(--accent);
  color: var(--bg-tertiary);
  border: none;
  padding: 6px 16px;
  border-radius: var(--radius);
  font-size: 13px;
  cursor: pointer;
}
</style>
