<template>
  <div class="file-tree">
    <div class="ft-header">
      <span class="ft-title">项目文件</span>
      <button class="ft-refresh" title="刷新" @click="refreshFiles">R</button>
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
        <p>该目录下暂无项目文件</p>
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

const projectStore = useProjectStore();
const sessionStore = useSessionStore();
const workspaceInput = ref(projectStore.rootPath || "");

watch(() => projectStore.rootPath, (newPath) => {
  if (newPath) {
    workspaceInput.value = newPath;
  }
});

function refreshFiles() {
  projectStore.loadFileTree();
}

async function setWorkspace() {
  const path = workspaceInput.value.trim();
  if (!path) return;
  const sessionId = sessionStore.activeSessionId;
  try {
    const res = await fetch("/api/project/init", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ path, workspaceId: sessionId }),
    });
    if (res.ok) {
      const data = await res.json();
      projectStore.setProject(data.rootPath, data.name, data.type);
      projectStore.setFiles(data.files || []);
    }
  } catch {
    // ignore
  }
}

async function createDefaultWorkspace() {
  const defaultPath = "/workspace";
  const sessionId = sessionStore.activeSessionId;
  try {
    const res = await fetch("/api/project/init", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ path: defaultPath, workspaceId: sessionId }),
    });
    if (res.ok) {
      const data = await res.json();
      projectStore.setProject(data.rootPath, data.name, data.type);
      projectStore.setFiles(data.files || []);
      workspaceInput.value = data.rootPath;
    }
  } catch {
    // ignore
  }
}

onMounted(() => {
  const sid = sessionStore.activeSessionId;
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
  padding: 24px 12px;
  text-align: center;
}

.ft-error {
  padding: 8px 12px;
  background: rgba(255, 0, 0, 0.08);
  border: 1px solid rgba(255, 0, 0, 0.2);
  border-radius: 4px;
  margin: 8px;
  color: #ff6b6b;
  font-size: 11px;
  word-break: break-all;
}

.ft-empty p {
  font-size: 13px;
  color: var(--text-muted);
  margin-bottom: 12px;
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
