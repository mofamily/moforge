<template>
  <div class="file-tree">
    <div class="ft-header">
      <span class="ft-title">项目文件</span>
    </div>
    <div v-if="sessionStore.switchError" class="ft-error">
      {{ sessionStore.switchError }}
    </div>
    <div class="ft-workspace" v-if="!projectStore.rootPath || projectStore.rootPath">
      <input
        class="ft-ws-input"
        v-model="workspaceInput"
        type="text"
        placeholder="输入工作空间目录路径..."
        @keyup.enter="setWorkspace"
      />
      <button class="ft-ws-btn" @click="setWorkspace" :disabled="!workspaceInput.trim()">确认</button>
      <button class="ft-ws-btn ft-ws-refresh" @click="refreshFiles" title="刷新文件列表">&#x21bb;</button>
    </div>
    <div class="ft-list">
      <div v-if="!projectStore.rootPath" class="ft-empty">
        <p>请在上方输入或选择工作空间目录</p>
        <button class="ft-default-btn" @click="createDefaultWorkspace">使用默认工作区</button>
      </div>
      <div v-else-if="projectStore.files.length === 0" class="ft-empty">
        <p>当前展示为空</p>
        <p class="ft-empty-tip">文件树会隐藏 .git、node_modules、tmp 等目录，且只展示有限层级。请先确认当前目录路径是否正确。</p>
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
import { ref, watch, onMounted } from "vue";
import { useProjectStore } from "../stores/project";
import { useSessionStore } from "../stores/session";
import FileTreeNode from "./FileTreeNode.vue";

/**
 * FileTree —— 工作空间文件树组件（侧边栏用）。
 * 职责：展示当前工作目录的文件树（递归渲染 FileTreeNode），
 * 提供工作空间路径输入、刷新、使用默认工作区等入口。
 * 文件树内容来源为 projectStore（已隐藏 .git / node_modules 等目录并限制层级）。
 */

const projectStore = useProjectStore();
const sessionStore = useSessionStore();
const workspaceInput = ref(projectStore.rootPath || "");

watch(() => projectStore.rootPath, (newPath) => {
  if (newPath) {
    workspaceInput.value = newPath;
  }
});

/** 重新拉取文件树（不改工作目录）。 */
function refreshFiles() {
  projectStore.loadFileTree();
}

/** 按输入框中的路径切换工作目录，并同步输入框显示。 */
async function setWorkspace() {
  const path = workspaceInput.value.trim();
  if (!path) return;
  await projectStore.setWorkspace(path);
  workspaceInput.value = projectStore.rootPath || path;
}

/** 一键使用默认工作区 /workspace。 */
async function createDefaultWorkspace() {
  const defaultPath = "/workspace";
  await projectStore.setWorkspace(defaultPath);
  workspaceInput.value = projectStore.rootPath || defaultPath;
}

onMounted(() => {
  const sid = sessionStore.activeSessionId;
  // 进入时先加载项目信息；若已有工作目录则展示文件树，否则回退到默认工作区。
  projectStore.loadProjectInfo(sid || undefined).then(() => {
    if (projectStore.rootPath) {
      workspaceInput.value = projectStore.rootPath;
      projectStore.loadFileTree();
    } else {
      createDefaultWorkspace();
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

.ft-workspace {
  display: flex;
  gap: 6px;
  padding: 0 12px 8px;
}

.ft-ws-input {
  flex: 1;
  padding: 6px 10px;
  background: var(--bg-input);
  border: 1px solid var(--border);
  border-radius: var(--radius);
  color: var(--text-primary);
  font-size: 12px;
  outline: none;
  font-family: var(--font-sans);
}

.ft-ws-input:focus {
  border-color: var(--accent);
}

.ft-ws-input::placeholder {
  color: var(--text-muted);
}

.ft-ws-btn {
  background: var(--accent);
  color: var(--bg-tertiary);
  border: none;
  padding: 6px 12px;
  border-radius: var(--radius);
  font-size: 12px;
  cursor: pointer;
  white-space: nowrap;
}

.ft-ws-btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.ft-ws-btn:hover:not(:disabled) {
  background: var(--accent-hover);
}

.ft-ws-refresh {
  background: none;
  border: 1px solid var(--border);
  color: var(--text-muted);
  font-size: 11px;
  width: 28px;
  height: 28px;
  border-radius: var(--radius);
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.ft-ws-refresh:hover {
  background: var(--bg-input);
  color: var(--text-primary);
}

.ft-list {
  flex: 1;
  overflow-y: auto;
  padding: 0 8px;
}

.ft-empty {
  padding: 32px 20px;
  text-align: center;
  color: var(--text-muted);
}

.ft-empty-tip {
  margin-top: 8px;
  font-size: 12px;
  line-height: 1.5;
}

.ft-default-btn {

  background: var(--bg-input);
  color: var(--text-primary);
  border: 1px solid var(--border);
  padding: 6px 16px;
  border-radius: var(--radius);
  font-size: 13px;
  cursor: pointer;
}

.ft-default-btn:hover {
  background: var(--bg-secondary);
  border-color: var(--accent);
}
</style>
