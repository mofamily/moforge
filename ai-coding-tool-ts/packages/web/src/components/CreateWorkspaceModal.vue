<template>
  <Teleport to="body">
    <div class="cwm-overlay" @click.self="emit('close')">
      <div class="cwm-dialog">
        <div class="cwm-header">
          <span class="cwm-title">新建工作空间</span>
          <button class="cwm-close" @click="emit('close')">X</button>
        </div>

        <div class="cwm-body">
          <label class="cwm-field">
            <span class="cwm-label">名称</span>
            <input
              ref="nameInput"
              v-model="name"
              class="cwm-input"
              placeholder="输入工作空间名称"
              @keyup.enter="handleConfirm"
            />
          </label>

          <label class="cwm-field">
            <span class="cwm-label">路径</span>
            <div class="cwm-path-row">
              <input
                v-model="path"
              class="cwm-input"
              placeholder="选择或输入工作目录（留空则使用默认目录）"
                @keyup.enter="handleConfirm"
              />
              <button class="cwm-browse-btn" @click="toggleBrowser">
                {{ showBrowser ? "收起" : "浏览" }}
              </button>
            </div>
          </label>

          <div v-if="showBrowser" class="cwm-browser">
            <div v-if="browserLoading" class="cwm-browser-loading">加载中...</div>
            <template v-else>
              <div class="cwm-browser-nav">
                <button
                  class="cwm-browser-up"
                  :disabled="!browserParent"
                  @click="navigateTo(browserParent!)"
                >
                  ..
                </button>
                <span class="cwm-browser-current">{{ browserCurrent }}</span>
              </div>
              <div class="cwm-browser-list">
                <div
                  v-for="dir in browserDirs"
                  :key="dir.path"
                  class="cwm-browser-item"
                  @click="selectDir(dir.path)"
                >
                  <span class="cwm-browser-icon"></span>
                  <span class="cwm-browser-name">{{ dir.name }}</span>
                </div>
                <div v-if="browserDirs.length === 0 && browserError" class="cwm-browser-empty">
                  {{ browserError }}
                </div>
              </div>
            </template>
          </div>
        </div>

        <div class="cwm-footer">
          <button class="cwm-btn cwm-btn-cancel" @click="emit('close')">取消</button>
          <button class="cwm-btn cwm-btn-confirm" :disabled="!name.trim()" @click="handleConfirm">
            确定
          </button>
        </div>
      </div>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
import { ref, nextTick } from "vue";
import { useProjectStore } from "../stores/project";
import { getAuthHeaders } from "../api/auth";

/**
 * 新建工作空间弹窗 — 输入名称与项目路径，并内置目录浏览器选择路径。
 *
 * 无 props。emits：
 * - close 取消/关闭。
 * - confirm 确认（携带 name、path）。
 * 通过 `defineExpose` 暴露 focus 供父组件聚焦名称输入框。
 */
const emit = defineEmits<{
  close: [];
  confirm: [name: string, path: string];
}>();

const name = ref("");
const path = ref("");
const nameInput = ref<HTMLInputElement>();

const showBrowser = ref(false);
const browserLoading = ref(false);
const browserCurrent = ref("");
const browserParent = ref<string | null>(null);
const browserDirs = ref<{ name: string; path: string }[]>([]);
const browserError = ref("");

defineExpose({ focus: () => nextTick(() => nameInput.value?.focus()) });

// 浏览：请求后端目录列表，渲染当前目录/父目录/子目录
async function loadDirs(dirPath: string) {
  browserLoading.value = true;
  browserError.value = "";
  try {
    const res = await fetch(`/api/project/dirs?path=${encodeURIComponent(dirPath)}`, {
      headers: { ...getAuthHeaders() },
    });
    if (res.ok) {
      const data = await res.json();
      browserDirs.value = data.dirs || [];
      browserParent.value = data.parent ?? null;
      browserCurrent.value = data.current ?? dirPath;
      browserError.value = data.exists === false ? "无法访问该目录" : "";
    } else {
      browserError.value = "无法访问该目录";
      browserDirs.value = [];
    }
  } catch {
    browserError.value = "请求失败";
    browserDirs.value = [];
  } finally {
    browserLoading.value = false;
  }
}

/** 解析目录浏览初始起点：已填路径优先；否则回落本机真实默认目录（resolveWorkspaceRoot 结果），不再用 /workspace。 */
async function resolveStartPath(): Promise<string> {
  const p = path.value?.trim();
  if (p) return p;
  const store = useProjectStore();
  const def = store.rootPath || store.defaultWorkspace || (await store.fetchDefaultWorkspace());
  return def || "/";
}

function toggleBrowser() {
  showBrowser.value = !showBrowser.value;
  if (showBrowser.value) {
    resolveStartPath().then((start) => loadDirs(start));
  }
}

function navigateTo(dirPath: string) {
  path.value = dirPath;
  loadDirs(dirPath);
}

function selectDir(dirPath: string) {
  path.value = dirPath;
  loadDirs(dirPath);
}

async function handleConfirm() {
  const n = name.value.trim();
  if (!n) return;
  // 路径留空：回落到本机真实默认目录（resolveWorkspaceRoot），不再写入不存在的 /workspace
  let finalPath = path.value.trim();
  if (!finalPath) {
    const store = useProjectStore();
    finalPath = store.rootPath || store.defaultWorkspace || (await store.fetchDefaultWorkspace());
  }
  emit("confirm", n, finalPath);
}
</script>

<style scoped>
.cwm-overlay {
  position: fixed;
  inset: 0;
  background: rgba(0, 0, 0, 0.5);
  display: flex;
  align-items: center;
  justify-content: center;
  z-index: 10000;
}

.cwm-dialog {
  background: var(--bg-primary);
  border: 1px solid var(--border);
  border-radius: 8px;
  width: 480px;
  max-height: 80vh;
  display: flex;
  flex-direction: column;
  box-shadow: 0 8px 32px rgba(0, 0, 0, 0.4);
}

.cwm-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 14px 18px;
  border-bottom: 1px solid var(--border);
  flex-shrink: 0;
}

.cwm-title {
  font-size: 15px;
  font-weight: 600;
  color: var(--text-primary);
}

.cwm-close {
  background: none;
  border: none;
  color: var(--text-muted);
  cursor: pointer;
  font-size: 16px;
  padding: 2px 6px;
  border-radius: 3px;
}

.cwm-close:hover {
  background: var(--bg-input);
  color: var(--text-primary);
}

.cwm-body {
  padding: 18px;
  display: flex;
  flex-direction: column;
  gap: 16px;
  overflow-y: auto;
  flex: 1;
}

.cwm-field {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.cwm-label {
  font-size: 13px;
  color: var(--text-secondary);
  font-weight: 500;
}

.cwm-input {
  padding: 8px 10px;
  border: 1px solid var(--border);
  border-radius: 4px;
  background: var(--bg-input);
  color: var(--text-primary);
  font-size: 13px;
  outline: none;
  transition: border-color .15s;
}

.cwm-input:focus {
  border-color: var(--accent);
}

.cwm-path-row {
  display: flex;
  gap: 8px;
}

.cwm-path-row .cwm-input {
  flex: 1;
}

.cwm-browse-btn {
  padding: 6px 14px;
  border: 1px solid var(--border);
  border-radius: 4px;
  background: var(--bg-input);
  color: var(--text-primary);
  font-size: 12px;
  cursor: pointer;
  white-space: nowrap;
  flex-shrink: 0;
}

.cwm-browse-btn:hover {
  background: var(--bg-secondary);
}

.cwm-browser {
  border: 1px solid var(--border);
  border-radius: 4px;
  max-height: 200px;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

.cwm-browser-loading {
  padding: 16px;
  text-align: center;
  color: var(--text-muted);
  font-size: 13px;
}

.cwm-browser-nav {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 10px;
  border-bottom: 1px solid var(--border);
  background: var(--bg-secondary);
  flex-shrink: 0;
}

.cwm-browser-up {
  background: var(--bg-input);
  border: 1px solid var(--border);
  border-radius: 3px;
  color: var(--text-primary);
  font-size: 16px;
  font-weight: 600;
  cursor: pointer;
  padding: 1px 8px;
  line-height: 1.4;
}

.cwm-browser-up:disabled {
  opacity: .3;
  cursor: default;
}

.cwm-browser-current {
  font-size: 12px;
  color: var(--text-muted);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.cwm-browser-list {
  overflow-y: auto;
  flex: 1;
}

.cwm-browser-item {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 10px;
  cursor: pointer;
  font-size: 13px;
  color: var(--text-primary);
}

.cwm-browser-item:hover {
  background: var(--bg-secondary);
}

.cwm-browser-icon {
  width: 10px;
  height: 10px;
  border: 1px solid var(--text-muted);
  border-radius: 2px;
  flex-shrink: 0;
  margin-right: 2px;
}

.cwm-browser-name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.cwm-browser-empty {
  padding: 16px;
  text-align: center;
  color: var(--text-muted);
  font-size: 13px;
}

.cwm-footer {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  padding: 12px 18px;
  border-top: 1px solid var(--border);
  flex-shrink: 0;
}

.cwm-btn {
  padding: 7px 20px;
  border-radius: 4px;
  font-size: 13px;
  cursor: pointer;
  border: 1px solid var(--border);
}

.cwm-btn-cancel {
  background: var(--bg-input);
  color: var(--text-primary);
}

.cwm-btn-cancel:hover {
  background: var(--bg-secondary);
}

.cwm-btn-confirm {
  background: var(--accent);
  color: #fff;
  border-color: var(--accent);
}

.cwm-btn-confirm:hover {
  opacity: .9;
}

.cwm-btn-confirm:disabled {
  opacity: .4;
  cursor: default;
}
</style>
