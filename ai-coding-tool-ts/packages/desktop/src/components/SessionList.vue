<template>
  <div class="session-list">
    <div class="sl-header">
      <span class="sl-title">会话</span>
      <button class="sl-new-btn" @click="handleNewSession" title="新建会话">+</button>
    </div>
    <div class="sl-items">
      <div
        v-for="session in sessionMgr.sessions.value"
        :key="session.id"
        class="sl-item"
        :class="{ active: sessionMgr.activeSessionId.value === session.id }"
        @click="sessionMgr.switchSession(session.id)"
        @dblclick="startRename(session)"
      >
        <div class="sl-item-icon">C</div>
        <div class="sl-item-info">
          <div class="sl-item-name" v-if="renamingId !== session.id">
            {{ session.name || "未命名会话" }}
          </div>
          <input
            v-else
            ref="renameInput"
            v-model="renameText"
            class="sl-item-input"
            @blur="finishRename(session.id)"
            @keydown.enter="finishRename(session.id)"
            @keydown.escape="renamingId = null"
          />
          <div class="sl-item-meta">
            {{ session.model }} · {{ session.messageCount }} 条消息
          </div>
        </div>
        <button
          class="sl-delete-btn"
          @click.stop="sessionMgr.deleteSession(session.id)"
          title="删除会话"
        >
          X
        </button>
      </div>
      <div v-if="sessionMgr.sessions.value.length === 0" class="sl-empty">
        暂无会话
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
/**
 * SessionList — 左侧会话列表（新建 / 切换 / 重命名 / 删除）。
 *
 * 组件职责：列举当前全部会话（useSession），支持单击切换、双击重命名、删除，
 * 以及通过「+」新建会话（新会话默认使用当前激活的模型服务商）。
 * 双击重命名时进入输入框并通过 nextTick 自动聚焦，避免用户手动点击。
 *
 * 关键依赖：useSession（会话状态）、useSettingsStore（默认模型）
 */
import { ref, nextTick } from "vue";
import { useSession, type SessionMeta } from "../composables/useSession";
import { useSettingsStore } from "../stores/settings";

const sessionMgr = useSession();
const settingsStore = useSettingsStore();

const renamingId = ref<string | null>(null);
const renameText = ref("");
const renameInput = ref<HTMLInputElement>();

function handleNewSession() {
  const provider = settingsStore.activeProvider;
  sessionMgr.createSession(
    `会话 ${sessionMgr.sessions.value.length + 1}`,
    "",
    provider?.model || "unknown"
  );
}

function startRename(session: SessionMeta) {
  renamingId.value = session.id;
  renameText.value = session.name;
  nextTick(() => {
    renameInput.value?.focus();
    renameInput.value?.select();
  });
}

function finishRename(id: string) {
  if (renameText.value.trim()) {
    sessionMgr.updateSessionName(id, renameText.value.trim());
  }
  renamingId.value = null;
}
</script>

<style scoped>
.session-list {
  flex: 1;
  overflow: hidden;
  display: flex;
  flex-direction: column;
  border-top: 1px solid var(--border);
}

.sl-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 10px 16px;
}

.sl-title {
  font-size: 12px;
  font-weight: 600;
  color: var(--text-muted);
  text-transform: uppercase;
  letter-spacing: 0.5px;
}

.sl-new-btn {
  background: var(--accent);
  color: var(--bg-tertiary);
  border: none;
  width: 22px;
  height: 22px;
  border-radius: 4px;
  cursor: pointer;
  font-size: 16px;
  display: flex;
  align-items: center;
  justify-content: center;
  font-weight: 700;
}

.sl-items {
  flex: 1;
  overflow-y: auto;
  padding: 0 8px;
}

.sl-item {
  display: flex;
  align-items: center;
  padding: 8px;
  border-radius: 6px;
  cursor: pointer;
  gap: 8px;
  transition: background var(--transition);
  margin-bottom: 2px;
}

.sl-item:hover {
  background: var(--bg-input);
}

.sl-item.active {
  background: rgba(137, 180, 250, 0.1);
}

.sl-item-icon {
  width: 28px;
  height: 28px;
  border-radius: 6px;
  background: var(--bg-input);
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 12px;
  font-weight: 700;
  color: var(--text-muted);
  flex-shrink: 0;
}

.sl-item-info {
  flex: 1;
  min-width: 0;
}

.sl-item-name {
  font-size: 13px;
  font-weight: 500;
  color: var(--text-primary);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.sl-item-input {
  background: var(--bg-input);
  border: 1px solid var(--accent);
  border-radius: 3px;
  color: var(--text-primary);
  font-size: 13px;
  padding: 2px 6px;
  width: 100%;
  outline: none;
}

.sl-item-meta {
  font-size: 11px;
  color: var(--text-muted);
  margin-top: 2px;
}

.sl-delete-btn {
  background: none;
  border: none;
  color: var(--text-muted);
  font-size: 12px;
  cursor: pointer;
  padding: 4px;
  border-radius: 4px;
  opacity: 0;
  transition: opacity var(--transition);
}

.sl-item:hover .sl-delete-btn {
  opacity: 1;
}

.sl-delete-btn:hover {
  color: var(--danger);
  background: rgba(243, 139, 168, 0.1);
}

.sl-empty {
  padding: 24px 12px;
  text-align: center;
  font-size: 13px;
  color: var(--text-muted);
}
</style>
