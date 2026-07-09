<template>
  <div class="workspace-list">
    <div class="wl-header">
      <h3 class="wl-title">工作空间</h3>
      <label class="wl-add" title="新建工作空间" @click="showCreateModal = true">+</label>
    </div>
    <div v-if="loading" class="wl-loading">加载中...</div>
    <div v-else-if="error" class="wl-error">{{ error }}</div>
    <div v-else-if="workspaces.length === 0" class="wl-empty">暂无工作空间</div>
    <div v-else class="wl-items">
      <div
        v-for="ws in workspaces"
        :key="ws.id"
        class="wl-item"
        :class="{ 'wl-active': ws.id === activeId }"
        @click="handleSwitch(ws.id)"
      >
        <span class="wl-icon">&#x1f4c1;</span>
        <div class="wl-body">
          <span class="wl-name">{{ ws.name || ws.projectPath?.split("/").pop() || "未命名" }}</span>
          <span class="wl-path" :title="ws.projectPath">{{ ws.projectPath || "默认路径" }}</span>
        </div>
        <span class="wl-count">{{ ws.messageCount ?? 0 }}</span>
      </div>
    </div>
    <div class="wl-footer">
      <button class="wl-refresh" @click="loadWorkspaces" title="刷新列表">刷新</button>
    </div>

    <CreateWorkspaceModal
      v-if="showCreateModal"
      ref="createModalRef"
      @close="closeCreateModal"
      @confirm="handleCreateConfirm"
    />

    <ConfirmModal
      v-if="duplicateSession"
      :message="`目录「${duplicateSession.projectPath}」已关联至「${duplicateSession.name}」，继续将合并历史对话，并更新为「${pendingName}」。`"
      @confirm="confirmMerge"
      @cancel="duplicateSession = null"
    />
  </div>
</template>

<script setup lang="ts">
import { ref, onMounted } from "vue";
import { useSessionStore } from "../stores/session";
import CreateWorkspaceModal from "./CreateWorkspaceModal.vue";
import ConfirmModal from "./ConfirmModal.vue";

const sessionStore = useSessionStore();

const workspaces = ref<any[]>([]);
const loading = ref(false);
const error = ref("");
const activeId = ref(sessionStore.activeSessionId || "");

const showCreateModal = ref(false);
const createModalRef = ref<InstanceType<typeof CreateWorkspaceModal>>();
const duplicateSession = ref<any>(null);
const pendingName = ref("");

async function loadWorkspaces() {
  loading.value = true;
  error.value = "";
  try {
    const { sessionApi } = await import("../api/session");
    workspaces.value = await sessionApi.list();
  } catch (e: any) {
    error.value = e?.message || "加载失败";
    workspaces.value = [];
  } finally {
    loading.value = false;
  }
}

async function handleSwitch(id: string) {
  activeId.value = id;
  await sessionStore.switchSession(id);
}

function closeCreateModal() {
  showCreateModal.value = false;
  duplicateSession.value = null;
}

async function handleCreateConfirm(name: string, projectPath: string) {
  if (projectPath) {
    const existing = workspaces.value.find((w) => w.projectPath === projectPath);
    if (existing) {
      pendingName.value = name;
      duplicateSession.value = existing;
      return;
    }
  }
  await doCreate(name, projectPath);
}

async function confirmMerge() {
  const existing = duplicateSession.value;
  const newName = pendingName.value;
  duplicateSession.value = null;
  pendingName.value = "";
  showCreateModal.value = false;
  if (existing) {
    try {
      const { sessionApi } = await import("../api/session");
      await sessionApi.update(existing.id, { name: newName });
      existing.name = newName;
    } catch { /* ignore */ }
    await handleSwitch(existing.id);
  }
}

async function doCreate(name: string, projectPath: string) {
  try {
    const { sessionApi } = await import("../api/session");
    const finalPath = projectPath || "";
    const created = await sessionApi.create({ name, projectPath: finalPath });
    showCreateModal.value = false;
    await loadWorkspaces();
    await handleSwitch(created.id);
  } catch (e: any) {
    error.value = e?.message || "创建失败";
  }
}

onMounted(loadWorkspaces);
</script>

<style scoped>
.workspace-list {
  display: flex;
  flex-direction: column;
  border-bottom: 1px solid var(--border);
  padding: 8px 0;
  max-height: 42%;
  overflow: hidden;
}

.wl-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 0 12px 6px;
}

.wl-title {
  font-size: 11px;
  font-weight: 600;
  color: var(--text-muted);
  text-transform: uppercase;
  letter-spacing: 0.5px;
  margin: 0;
}

.wl-add {
  font-size: 16px;
  color: var(--text-muted);
  cursor: pointer;
  width: 20px;
  height: 20px;
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: 4px;
  transition: background var(--transition);
}

.wl-add:hover {
  background: var(--bg-hover);
  color: var(--accent);
}

.wl-loading,
.wl-error,
.wl-empty {
  padding: 8px 12px;
  font-size: 12px;
  color: var(--text-muted);
}

.wl-error {
  color: var(--danger);
}

.wl-items {
  flex: 1;
  overflow-y: auto;
  padding: 0 6px;
}

.wl-item {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 8px;
  border-radius: var(--radius);
  cursor: pointer;
  transition: background var(--transition);
}

.wl-item:hover {
  background: var(--bg-hover);
}

.wl-item.wl-active {
  background: rgba(137, 180, 250, 0.12);
}

.wl-icon {
  flex-shrink: 0;
  font-size: 14px;
}

.wl-body {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 1px;
}

.wl-name {
  font-size: 13px;
  font-weight: 500;
  color: var(--text-primary);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.wl-path {
  font-size: 10px;
  color: var(--text-muted);
  font-family: var(--font-mono);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.wl-count {
  flex-shrink: 0;
  font-size: 11px;
  color: var(--text-muted);
  background: var(--bg-input);
  padding: 1px 6px;
  border-radius: 8px;
}

.wl-footer {
  padding: 4px 12px 0;
}

.wl-refresh {
  font-size: 10px;
  color: var(--text-muted);
  background: none;
  border: none;
  cursor: pointer;
  padding: 0;
}

.wl-refresh:hover {
  color: var(--accent);
}
</style>
