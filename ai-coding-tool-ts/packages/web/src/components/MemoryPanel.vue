<template>
  <div class="memory-panel">
    <div class="mp-header">
      <h4>用户记忆</h4>
      <div class="mp-actions">
        <button class="mp-btn" @click="loadProfile" title="刷新">⟳</button>
        <button class="mp-btn" @click="exportProfile" title="导出">⬇</button>
        <button class="mp-btn" @click="triggerImport" title="导入">⬆</button>
        <input ref="importInput" type="file" accept=".json" style="display:none" @change="onImportFile" />
        <button class="mp-btn mp-danger" @click="clearProfile" title="清空全部记忆">🗑</button>
      </div>
    </div>
    <div class="mp-body">
      <div v-if="loading" class="mp-hint">加载中…</div>
      <div v-else-if="entries.length === 0" class="mp-hint">暂无记忆。Agent 会在每轮对话后自动沉淀你的提问、反馈与偏好。</div>
      <div v-else class="mp-list">
        <div v-for="(e, i) in entries" :key="i" class="mp-entry">
          <div class="mp-entry-head">
            <span class="mp-kind" :class="`k-${e.kind}`">{{ kindLabel(e.kind) }}</span>
            <span class="mp-time">{{ formatTime(e.timestamp) }}</span>
          </div>
          <div class="mp-text">{{ e.text }}</div>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, onMounted } from "vue";
import { ElMessage, ElMessageBox } from "element-plus";

/**
 * MemoryPanel —— 用户记忆面板（问题6/§4.6 持久记忆）。
 * 展示 user_profile 集合的全部条目（规划推理/中断反馈/偏好），
 * 支持导出/导入（跨设备迁移）与清空（重置）。
 */
interface UserProfileEntry {
  kind: 'planner_thinking' | 'interrupt_feedback' | 'preference';
  text: string;
  sessionId?: string;
  timestamp?: number;
}

const entries = ref<UserProfileEntry[]>([]);
const loading = ref(false);
const importInput = ref<HTMLInputElement>();

async function loadProfile() {
  loading.value = true;
  try {
    const res = await fetch("/api/memory/profile");
    if (res.ok) {
      const data = await res.json();
      entries.value = data.entries || [];
    }
  } catch {
    // ignore
  } finally {
    loading.value = false;
  }
}

async function exportProfile() {
  try {
    const res = await fetch("/api/memory/profile/export");
    if (res.ok) {
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "user_profile.json";
      a.click();
      URL.revokeObjectURL(url);
    }
  } catch {
    ElMessage.error("导出失败");
  }
}

function triggerImport() {
  importInput.value?.click();
}

async function onImportFile(e: Event) {
  const input = e.target as HTMLInputElement;
  if (!input.files || !input.files[0]) return;
  const file = input.files[0];
  const text = await file.text();
  try {
    const res = await fetch("/api/memory/profile/import", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ json: text }),
    });
    if (res.ok) {
      ElMessage.success("导入成功");
      await loadProfile();
    } else {
      const err = await res.json().catch(() => ({}));
      ElMessage.error(err.error || "导入失败");
    }
  } catch {
    ElMessage.error("导入失败");
  }
  input.value = "";
}

async function clearProfile() {
  try {
    await ElMessageBox.confirm("确定清空全部用户记忆？此操作不可撤销。", "清空记忆", {
      confirmButtonText: "清空",
      cancelButtonText: "取消",
      type: "warning",
    });
  } catch {
    return; // 用户取消
  }
  try {
    const res = await fetch("/api/memory/profile", { method: "DELETE" });
    if (res.ok) {
      ElMessage.success("已清空");
      entries.value = [];
    }
  } catch {
    ElMessage.error("清空失败");
  }
}

function kindLabel(kind: string): string {
  switch (kind) {
    case 'planner_thinking': return '规划推理';
    case 'interrupt_feedback': return '中断反馈';
    case 'preference': return '偏好';
    case 'user_question': return '用户提问';
    default: return kind;
  }
}

function formatTime(ts?: number): string {
  if (!ts) return '';
  const d = new Date(ts);
  return `${d.getMonth() + 1}/${d.getDate()} ${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`;
}

onMounted(loadProfile);
</script>

<style scoped>
.memory-panel {
  display: flex;
  flex-direction: column;
  height: 100%;
  overflow: hidden;
}
.mp-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 8px 12px;
  border-bottom: 1px solid var(--border);
}
.mp-header h4 {
  margin: 0;
  font-size: 13px;
  color: var(--text-primary);
}
.mp-actions {
  display: flex;
  gap: 4px;
}
.mp-btn {
  width: 26px;
  height: 26px;
  border: 1px solid var(--border);
  border-radius: var(--radius);
  background: var(--bg-input);
  color: var(--text-secondary);
  cursor: pointer;
  font-size: 13px;
  display: flex;
  align-items: center;
  justify-content: center;
}
.mp-btn:hover {
  border-color: var(--accent);
  color: var(--accent);
}
.mp-btn.mp-danger:hover {
  border-color: var(--danger, #f38ba8);
  color: var(--danger, #f38ba8);
}
.mp-body {
  flex: 1;
  overflow-y: auto;
  padding: 8px 12px;
}
.mp-hint {
  font-size: 12px;
  color: var(--text-muted);
  text-align: center;
  padding: 24px 0;
}
.mp-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.mp-entry {
  border: 1px solid var(--border);
  border-radius: var(--radius);
  padding: 8px 10px;
  background: var(--bg-input);
}
.mp-entry-head {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-bottom: 4px;
}
.mp-kind {
  font-size: 10px;
  padding: 1px 6px;
  border-radius: 8px;
  font-weight: 600;
}
.mp-kind.k-planner_thinking { background: rgba(137, 180, 250, 0.15); color: var(--accent); }
.mp-kind.k-interrupt_feedback { background: rgba(249, 226, 175, 0.15); color: #f9e2af; }
.mp-kind.k-preference { background: rgba(166, 227, 161, 0.15); color: var(--success, #a6e3a1); }
.mp-kind.k-user_question { background: rgba(137, 180, 250, 0.12); color: #89b4fa; }
.mp-time {
  font-size: 10px;
  color: var(--text-muted);
  margin-left: auto;
}
.mp-text {
  font-size: 12px;
  color: var(--text-secondary);
  line-height: 1.5;
  white-space: pre-wrap;
  word-break: break-word;
  max-height: 100px;
  overflow-y: auto;
}
</style>
