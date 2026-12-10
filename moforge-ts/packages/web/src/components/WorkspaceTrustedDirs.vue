<template>
  <Teleport to="body">
    <div v-if="visible" class="wtd-overlay" @click.self="close">
      <div class="wtd-dialog" role="dialog" aria-modal="true" aria-label="工作空间受信任目录">
        <header class="wtd-header">
          <span>工作空间受信任目录</span>
          <button class="wtd-close" @click="close" aria-label="关闭">×</button>
        </header>
        <div class="wtd-body">
          <div class="wtd-workspace" :title="workspacePath">
            <span>所属工作空间</span>
            <code>{{ workspacePath || '未选择' }}</code>
          </div>

          <button class="wtd-add" :disabled="picking || !workspacePath" @click="addDir">
            {{ picking ? '等待选择…' : '＋ 选择目录' }}
          </button>

          <div v-if="loading" class="wtd-tip">加载中…</div>
          <div v-else-if="error" class="wtd-error">加载失败：{{ error }}</div>
          <div v-else-if="dirs.length === 0" class="wtd-empty">
            尚未添加。添加后，Agent 在该工作空间下处理这些目录时不再弹路径授权卡。
          </div>
          <div v-else class="wtd-list">
            <div class="wtd-row" v-for="dir in dirs" :key="dir">
              <code>{{ dir }}</code>
              <button class="wtd-remove" @click="removeDir(dir)">移除</button>
            </div>
          </div>

          <p class="wtd-note">
            仅对该工作空间生效，同一工作空间下的会话共享；不会绕过凭据保护、危险命令、删除 / git push 与工具确认。
          </p>
        </div>
        <footer class="wtd-footer">
          <button class="wtd-done" @click="close">完成</button>
        </footer>
      </div>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
import { ref, watch } from "vue";
import { ElMessage } from "element-plus";
import { sessionApi } from "../api/session";
import { getAuthHeaders } from "../api/auth";

/**
 * WorkspaceTrustedDirs —— 工作空间级受信任目录管理（#289 修正版）。
 *
 * 只负责一个工作空间（projectPath）：目录只能通过系统/原生对话框选择，不提供手输框；
 * 可连续添加多个，增删即时持久化到该工作空间，不写全局 config.json。
 */
const props = defineProps<{
  visible: boolean;
  workspacePath: string;
}>();
const emit = defineEmits<{
  close: [];
  "update:visible": [value: boolean];
}>();

const dirs = ref<string[]>([]);
const loading = ref(false);
const picking = ref(false);
const error = ref("");

function close() {
  emit("close");
  emit("update:visible", false);
}

async function load() {
  if (!props.workspacePath) {
    dirs.value = [];
    error.value = "";
    return;
  }
  loading.value = true;
  error.value = "";
  try {
    dirs.value = await sessionApi.getTrustedDirs(props.workspacePath);
  } catch (e: any) {
    error.value = e?.message || String(e);
  } finally {
    loading.value = false;
  }
}

watch(
  () => [props.visible, props.workspacePath] as const,
  ([v]) => {
    if (v) void load();
  },
);

async function persist(next: string[]) {
  dirs.value = await sessionApi.setTrustedDirs(props.workspacePath, next);
}

function same(a: string, b: string): boolean {
  const win = typeof navigator !== "undefined" && /Windows/i.test(navigator.userAgent);
  return win ? a.toLowerCase() === b.toLowerCase() : a === b;
}

/** 只走系统/原生目录选择，绝不提供文本输入口。 */
async function addDir() {
  if (picking.value) return;
  picking.value = true;
  try {
    let picked = "";
    if (window.moforgeDesktop) {
      picked = (await window.moforgeDesktop.pickDirectory()) || "";
    } else {
      const res = await fetch("/api/system/pick-directory", {
        method: "POST",
        headers: { ...getAuthHeaders() },
      });
      if (!res.ok) {
        const msg = await res.json().catch(() => null);
        ElMessage.warning(msg?.error || "无法打开系统目录选择窗口");
        return;
      }
      const ct = String(res.headers.get("content-type") || "");
      if (!ct.includes("application/json")) {
        ElMessage.warning("server 未重启（旧进程无此接口），请完全重启 dev:web 后再试");
        return;
      }
      const d = (await res.json()) as { path?: string | null };
      picked = d?.path || "";
    }
    if (!picked) return;
    if (same(picked, props.workspacePath)) {
      ElMessage.warning("当前工作目录本身无需添加");
      return;
    }
    if (dirs.value.some((d) => same(d, picked))) {
      ElMessage.warning("该目录已添加");
      return;
    }
    await persist([...dirs.value, picked]);
    ElMessage.success("已添加，立即对该工作空间生效");
  } catch (e: any) {
    ElMessage.error(`选择或保存目录失败：${e?.message || 'unknown'}`);
  } finally {
    picking.value = false;
  }
}

async function removeDir(dir: string) {
  try {
    await persist(dirs.value.filter((d) => d !== dir));
    ElMessage.success("已移除");
  } catch (e: any) {
    ElMessage.error(`移除失败：${e?.message || 'unknown'}`);
  }
}
</script>

<style scoped>
.wtd-overlay {
  position: fixed;
  inset: 0;
  background: rgba(0, 0, 0, 0.55);
  display: flex;
  align-items: center;
  justify-content: center;
  z-index: 1200;
  backdrop-filter: blur(2px);
}
.wtd-dialog {
  width: 560px;
  max-width: 94vw;
  max-height: 86vh;
  display: flex;
  flex-direction: column;
  background: var(--bg-primary);
  border: 1px solid var(--border);
  border-radius: 12px;
  box-shadow: 0 20px 60px rgba(0, 0, 0, 0.45);
  overflow: hidden;
}
.wtd-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 12px 16px;
  border-bottom: 1px solid var(--border);
  background: var(--bg-secondary);
  font-size: 14px;
  font-weight: 600;
  color: var(--text-primary);
}
.wtd-close {
  width: 24px;
  height: 24px;
  border: none;
  background: transparent;
  color: var(--text-muted);
  font-size: 16px;
  cursor: pointer;
  border-radius: 4px;
}
.wtd-close:hover { background: var(--bg-hover); color: var(--text-primary); }
.wtd-body {
  padding: 16px;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.wtd-workspace {
  display: flex;
  align-items: baseline;
  gap: 10px;
  padding: 10px 12px;
  background: var(--bg-input);
  border-radius: 8px;
}
.wtd-workspace span {
  flex-shrink: 0;
  font-size: 12px;
  color: var(--text-muted);
}
.wtd-workspace code {
  flex: 1;
  min-width: 0;
  overflow-wrap: anywhere;
  font-size: 12px;
  color: var(--text-primary);
}
.wtd-add {
  align-self: flex-start;
  background: var(--accent);
  color: #fff;
  border: none;
  border-radius: 8px;
  padding: 7px 14px;
  font-size: 13px;
  cursor: pointer;
}
.wtd-add:disabled { opacity: 0.55; cursor: not-allowed; }
.wtd-tip, .wtd-empty {
  font-size: 13px;
  color: var(--text-muted);
  padding: 12px;
  background: var(--bg-input);
  border-radius: 8px;
  line-height: 1.6;
}
.wtd-error { font-size: 13px; color: var(--danger); }
.wtd-list { display: flex; flex-direction: column; gap: 6px; }
.wtd-row {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 8px 10px;
  background: var(--bg-input);
  border-radius: 8px;
}
.wtd-row code {
  flex: 1;
  min-width: 0;
  overflow-wrap: anywhere;
  font-size: 12px;
  color: var(--text-primary);
}
.wtd-remove {
  flex-shrink: 0;
  background: transparent;
  border: 1px solid var(--border);
  color: var(--danger);
  font-size: 12px;
  padding: 3px 10px;
  border-radius: 6px;
  cursor: pointer;
}
.wtd-remove:hover { background: rgba(207, 34, 46, 0.1); }
.wtd-note {
  margin: 0;
  font-size: 12px;
  line-height: 1.6;
  color: var(--text-muted);
}
.wtd-footer {
  display: flex;
  justify-content: flex-end;
  padding: 10px 16px;
  border-top: 1px solid var(--border);
  background: var(--bg-secondary);
}
.wtd-done {
  background: var(--bg-input);
  border: 1px solid var(--border);
  color: var(--text-primary);
  font-size: 13px;
  padding: 6px 16px;
  border-radius: 6px;
  cursor: pointer;
}
.wtd-done:hover { border-color: var(--accent); }
</style>
