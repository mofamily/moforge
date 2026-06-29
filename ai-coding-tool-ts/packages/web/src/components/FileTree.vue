<template>
  <div class="file-tree">
    <div class="ft-header">
      <span class="ft-title">项目文件</span>
      <button class="ft-refresh" title="刷新" @click="refreshFiles">R</button>
    </div>
    <div class="ft-list">
      <div v-if="!projectStore.rootPath || projectStore.files.length === 0" class="ft-empty">
        <p v-if="!projectStore.rootPath">请选择或创建工作空间</p>
        <p v-else>暂无项目文件</p>
        <button class="ft-open-btn" @click="openProject">选取工作空间</button>
        <button class="ft-default-btn" @click="createDefaultWorkspace">使用默认工作区</button>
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
import FileTreeNode from "./FileTreeNode.vue";

const projectStore = useProjectStore();

function refreshFiles() {
  projectStore.loadFileTree();
}

async function openProject() {
  await projectStore.loadProjectInfo();
  if (projectStore.rootPath) {
    await projectStore.loadFileTree();
  } else {
    await createDefaultWorkspace();
  }
}

async function createDefaultWorkspace() {
  const timestamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
  const defaultPath = `/tmp/workspace-${timestamp}`;
  try {
    const res = await fetch("/api/project/init", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ path: defaultPath }),
    });
    if (res.ok) {
      const data = await res.json();
      projectStore.setProject(data.rootPath, data.name, data.type);
      projectStore.setFiles(data.files || []);
    }
  } catch {
    projectStore.setProject(defaultPath, `workspace-${timestamp}`, "default");
  }
}

onMounted(() => {
  projectStore.loadProjectInfo().then(() => {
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

.ft-default-btn {
  background: var(--bg-input);
  color: var(--text-primary);
  border: 1px solid var(--border);
  padding: 6px 16px;
  border-radius: var(--radius);
  font-size: 13px;
  cursor: pointer;
  margin-top: 8px;
}

.ft-default-btn:hover {
  background: var(--bg-secondary);
  border-color: var(--accent);
}
</style>
