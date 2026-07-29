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
          <!-- 两层目录展示（§2.5）：层1 = 项目工作根（agent 绑定）；层2 = 任务隔离子目录 -->
          <span class="wl-path" :title="ws.projectPath">{{ ws.projectPath || "默认路径" }}</span>
          <span
            v-if="ws.workspaceDir && ws.workspaceDir !== ws.projectPath"
            class="wl-path wl-taskdir"
            :title="ws.workspaceDir"
          >└ {{ ws.workspaceDir.replace(/\\/g, "/").split("/").filter(Boolean).pop() }}</span>
        </div>
        <span class="wl-count">{{ ws.messageCount ?? 0 }}</span>
        <button
          class="wl-delete"
          title="删除会话"
          @click.stop="showDelete(ws)"
        >&#x2715;</button>
      </div>
    </div>
    <div class="wl-footer">
      <button class="wl-refresh" @click="loadWorkspaces" title="刷新列表">刷新</button>
      <button class="wl-cleanup" @click="cleanupInvalid" title="清理无文件路径的会话">清理无效</button>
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

    <ConfirmModal
      v-if="deleteTarget"
      :message="`确定要删除会话「${deleteTarget.name || deleteTarget.projectPath || '未命名'}」吗？所有对话历史将被永久删除。`"
      @confirm="confirmDelete"
      @cancel="deleteTarget = null"
    />
  </div>
</template>

<script setup lang="ts">
import { ref, onMounted, onUnmounted } from "vue";
import { useSessionStore } from "../stores/session";
import CreateWorkspaceModal from "./CreateWorkspaceModal.vue";
import ConfirmModal from "./ConfirmModal.vue";

/**
 * 工作空间列表（V1 侧边栏）— 展示/切换/新建/删除/清理会话，并每 5 秒静默刷新。
 *
 * 新建时若路径已存在会话，弹出「合并历史」确认；删除会同时清理激活态与消息。
 * 无 props/emits，交互直接驱动 sessionStore。
 */
const sessionStore = useSessionStore();

const workspaces = ref<any[]>([]);
const loading = ref(false);
const error = ref("");
const activeId = ref(sessionStore.activeSessionId || "");

const showCreateModal = ref(false);
const createModalRef = ref<InstanceType<typeof CreateWorkspaceModal>>();
const duplicateSession = ref<any>(null);
const pendingName = ref("");
const deleteTarget = ref<any>(null);

let refreshTimer: ReturnType<typeof setInterval> | null = null;

// 带加载态与错误提示的列表拉取
async function loadWorkspaces() {
  loading.value = true;
  error.value = "";
  try {
    const { sessionApi } = await import("../api/session");
    workspaces.value = await sessionApi.list();
    if (!activeId.value) {
      activeId.value = sessionStore.activeSessionId || "";
    }
  } catch (e: any) {
    error.value = e?.message || "加载失败";
    workspaces.value = [];
  } finally {
    loading.value = false;
  }
}

// 无错误提示的后台刷新（不闪烁加载态）
async function silentRefresh() {
  try {
    const { sessionApi } = await import("../api/session");
    workspaces.value = await sessionApi.list();
    if (!activeId.value) {
      activeId.value = sessionStore.activeSessionId || "";
    }
  } catch { /* 静默失败 */ }
}

function startAutoRefresh() {
  stopAutoRefresh();
  refreshTimer = setInterval(silentRefresh, 5000);
}

function stopAutoRefresh() {
  if (refreshTimer) {
    clearInterval(refreshTimer);
    refreshTimer = null;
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

// 新建时检测路径重复：命中则转入「合并确认」流程，否则直接创建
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

// 合并：将已有会话改名为新名并切换到它（历史对话沿用）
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

function showDelete(ws: any) {
  deleteTarget.value = ws;
}

async function confirmDelete() {
  const target = deleteTarget.value;
  deleteTarget.value = null;
  if (!target) return;
  try {
    const { sessionApi } = await import("../api/session");
    await sessionApi.delete(target.id);
    if (sessionStore.activeSessionId === target.id) {
      sessionStore.activeSessionId = null;
      activeId.value = "";
      const { useChatStore } = await import("../stores/chat");
      useChatStore().clearMessages();
    }
    await loadWorkspaces();
  } catch (e: any) {
    error.value = e?.message || "删除失败";
  }
}

// 批量删除无项目路径的无效会话（清数据不一致）
async function cleanupInvalid() {
  const invalid = workspaces.value.filter((w) => !w.projectPath);
  if (invalid.length === 0) return;
  try {
    const { sessionApi } = await import("../api/session");
    for (const w of invalid) {
      await sessionApi.delete(w.id);
    }
    if (invalid.some((w) => w.id === activeId.value)) {
      activeId.value = "";
      sessionStore.activeSessionId = null;
    }
    await loadWorkspaces();
  } catch (e: any) {
    error.value = e?.message || "清理失败";
  }
}

onMounted(() => {
  loadWorkspaces();
  startAutoRefresh();
});

onUnmounted(stopAutoRefresh);
</script>

<style scoped>
.workspace-list {
  display: flex;
  flex-direction: column;
  height: 100%;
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

/* 层2 任务隔离子目录（两层目录展示，§2.5）：弱化次级信息 */
.wl-taskdir {
  opacity: 0.75;
  font-size: 9px;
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
  display: flex;
  justify-content: space-between;
  align-items: center;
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

.wl-cleanup {
  font-size: 10px;
  color: var(--danger);
  background: none;
  border: none;
  cursor: pointer;
  padding: 0;
}

.wl-cleanup:hover {
  opacity: .8;
}

.wl-delete {
  flex-shrink: 0;
  font-size: 14px;
  color: var(--text-muted);
  background: none;
  border: none;
  cursor: pointer;
  padding: 2px 4px;
  border-radius: 3px;
  opacity: 0;
  transition: opacity .15s, color .15s;
}

.wl-item:hover .wl-delete {
  opacity: 1;
}

.wl-delete:hover {
  color: var(--danger);
  background: rgba(239, 68, 68, 0.1);
}
</style>
