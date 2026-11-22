<template>
  <div class="rag-viewer">
    <div class="rv-header">
      <h4>向量库（zvec RAG）</h4>
      <div class="rv-actions">
        <button class="rv-btn" @click="indexCodebase(false)" :disabled="busy || !ragReady" :title="indexDisabledReason">增量索引</button>
        <button class="rv-btn" @click="indexCodebase(true)" :disabled="busy || !ragReady" :title="indexDisabledReason">重建索引</button>
        <button class="rv-btn" @click="refreshAll" :disabled="loading">刷新</button>
      </div>
    </div>

    <!-- #230：RAG 未就绪时给出人话原因与下一步，不再让按钮「能点但必然失败」 -->
    <div v-if="!ragReady" class="rv-warning">
      <span>{{ disabledHint }}</span>
      <button class="rv-link" @click="openSemanticSettings">去设置</button>
    </div>

    <div v-if="loading" class="rv-hint">加载中…</div>
    <div v-else-if="collections.length === 0" class="rv-hint">
      暂无向量集合。启用「语义检索」后，对话轮次 / 用户画像 / 任务步骤会自动向量化入库；代码集合可在此手动索引。
    </div>
    <div v-else class="rv-body">
      <div class="rv-list">
        <template v-for="g in groupedCollections" :key="g.key">
          <div class="rv-group">{{ g.label }}</div>
          <div
            v-for="c in g.items"
            :key="c.name"
            class="rv-col"
            :class="{ active: selected === c.name }"
            @click="selectCollection(c.name)"
          >
            <span class="rv-col-name">{{ c.name }}</span>
            <span class="rv-col-count">{{ c.docCount }}</span>
          </div>
        </template>
      </div>
      <div class="rv-docs" v-if="selected">
        <div class="rv-docs-head">{{ selected }} 的文档（{{ documents.length }}）</div>
        <div v-if="docLoading" class="rv-hint">加载中…</div>
        <div v-else-if="documents.length === 0" class="rv-hint">该集合暂无文档。</div>
        <div v-else class="rv-doc" v-for="(d, i) in documents" :key="i">
          <div class="rv-doc-id">{{ d.id }}</div>
          <div class="rv-doc-preview">{{ d.preview }}</div>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, onMounted } from "vue";
import { ElMessage } from "element-plus";
import { useSettingsStore } from "../stores/settings";
import { getAuthHeaders } from "../api/auth";

/** #77 Phase5：向量库可视化（#73）。展示 zvec 集合与文档，并提供手动索引入口。 */
interface RagCollection {
  name: string;
  docCount: number;
}
interface RagDocument {
  id: string;
  fields: Record<string, any>;
  preview: string;
}

const collections = ref<RagCollection[]>([]);

/** #219：按用途分组，明确「哪些集合是记忆」，而不是让人以为向量库只存代码。 */
const GROUPS = [
  { key: "profile", label: "全局记忆", test: (n: string) => n === "user_profile" },
  { key: "session", label: "会话记忆", test: (n: string) => n.startsWith("sessions_") },
  { key: "task", label: "任务步骤", test: (n: string) => n === "task_steps" },
  { key: "code", label: "代码索引", test: (n: string) => n !== "user_profile" && !n.startsWith("sessions_") && n !== "task_steps" },
];
const groupedCollections = computed(() =>
  GROUPS.map((g) => ({ key: g.key, label: g.label, items: collections.value.filter((c) => g.test(c.name)) }))
    .filter((g) => g.items.length > 0),
);
const documents = ref<RagDocument[]>([]);
const selected = ref<string>("");
const loading = ref(false);
const docLoading = ref(false);
const busy = ref(false);

/** #230：索引按钮的可用性由服务端 RAG 状态决定（配置未就绪时禁用并给下一步）。 */
const ragStatus = ref<{ hasRagService?: boolean; reason?: string; configured?: boolean }>({});
const ragReady = computed(() => ragStatus.value.hasRagService === true);
const disabledHint = computed(() =>
  ragStatus.value.reason
    ? `语义检索未就绪：${ragStatus.value.reason}`
    : "语义检索未就绪：请在「设置 → 语义检索」启用并配置 Embedding（模型 / API 地址 / 密钥）。",
);
const indexDisabledReason = computed(() => (ragReady.value ? "索引当前工作区代码" : disabledHint.value));
const settingsStore = useSettingsStore();
function openSemanticSettings() {
  settingsStore.openSettings("semantic");
}

async function loadStatus() {
  try {
    const res = await fetch("/api/rag/status", { headers: { ...getAuthHeaders() } });
    if (res.ok) ragStatus.value = await res.json();
  } catch { /* 状态拉取失败按未就绪处理，避免误放开按钮 */ }
}

async function refreshAll() {
  await Promise.all([loadStatus(), loadCollections()]);
}

async function loadCollections() {
  loading.value = true;
  try {
    const res = await fetch("/api/rag/collections", { headers: { ...getAuthHeaders() } });
    if (res.ok) {
      const data = await res.json();
      collections.value = data.collections || [];
    }
  } catch {
    collections.value = [];
  } finally {
    loading.value = false;
  }
}

async function selectCollection(name: string) {
  selected.value = name;
  docLoading.value = true;
  documents.value = [];
  try {
    const res = await fetch(`/api/rag/collections/${encodeURIComponent(name)}/documents?limit=100`, { headers: { ...getAuthHeaders() } });
    if (res.ok) {
      const data = await res.json();
      documents.value = data.documents || [];
    }
  } catch {
    documents.value = [];
  } finally {
    docLoading.value = false;
  }
}

async function indexCodebase(full: boolean) {
  busy.value = true;
  try {
    const res = await fetch("/api/rag/index", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...getAuthHeaders() },
      body: JSON.stringify({ full }),
    });
    if (res.ok) {
      await loadCollections();
      ElMessage.success(full ? "重建索引已完成" : "增量索引已完成");
    } else {
      const e = await res.json().catch(() => ({}));
      // #230：失败必须可见（旧实现只 console.warn，用户看到「点了没反应」）
      ElMessage.error(e.action || e.error || "索引失败，请检查语义检索配置");
      if (res.status === 409) await loadStatus();
    }
  } catch (err) {
    ElMessage.error(`索引请求失败：${err instanceof Error ? err.message : String(err)}`);
  } finally {
    busy.value = false;
  }
}

onMounted(refreshAll);
</script>

<style scoped>
.rag-viewer { display: flex; flex-direction: column; height: 100%; overflow: hidden; }
.rv-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 8px 12px;
  border-bottom: 1px solid var(--border);
}
.rv-header h4 { margin: 0; font-size: 13px; color: var(--text-primary); }
.rv-actions { display: flex; gap: 6px; }
.rv-btn {
  height: 26px;
  padding: 0 10px;
  border: 1px solid var(--border);
  border-radius: var(--radius);
  background: var(--bg-input);
  color: var(--text-secondary);
  cursor: pointer;
  font-size: 12px;
}
.rv-btn:hover:not(:disabled) { border-color: var(--accent); color: var(--accent); }
.rv-btn:disabled { opacity: 0.5; cursor: default; }
.rv-warning {
  display: flex; align-items: center; gap: 10px; flex-wrap: wrap;
  padding: 8px 10px; margin-bottom: 8px; font-size: 12px;
  color: var(--warning); background: rgba(224, 175, 104, .08);
  border: 1px solid var(--warning); border-radius: 6px;
}
.rv-link {
  background: none; border: none; padding: 0; cursor: pointer;
  color: var(--accent); font-size: 12px; text-decoration: underline;
}
.rv-hint {
  font-size: 12px;
  color: var(--text-muted);
  text-align: center;
  padding: 24px 12px;
}
.rv-body { flex: 1; display: flex; overflow: hidden; }
.rv-list {
  width: 200px;
  border-right: 1px solid var(--border);
  overflow-y: auto;
  padding: 6px;
}
.rv-group { font-size: 10px; color: var(--text-muted); padding: 8px 8px 4px; letter-spacing: 0.5px; }
.rv-col {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 6px 8px;
  border-radius: var(--radius);
  cursor: pointer;
  font-size: 12px;
}
.rv-col:hover { background: var(--bg-input); }
.rv-col.active { background: var(--accent); color: #fff; }
.rv-col-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.rv-col-count {
  margin-left: 8px;
  font-size: 10px;
  padding: 0 6px;
  border-radius: 8px;
  background: rgba(137, 180, 250, 0.15);
  color: var(--accent);
}
.rv-col.active .rv-col-count { background: rgba(255, 255, 255, 0.25); color: #fff; }
.rv-docs { flex: 1; overflow-y: auto; padding: 8px 12px; }
.rv-docs-head {
  font-size: 12px;
  color: var(--text-secondary);
  margin-bottom: 8px;
  font-weight: 600;
}
.rv-doc {
  border: 1px solid var(--border);
  border-radius: var(--radius);
  padding: 8px 10px;
  margin-bottom: 8px;
  background: var(--bg-input);
}
.rv-doc-id {
  font-size: 11px;
  color: var(--accent);
  margin-bottom: 4px;
  word-break: break-all;
}
.rv-doc-preview {
  font-size: 12px;
  color: var(--text-secondary);
  line-height: 1.5;
  white-space: pre-wrap;
  word-break: break-word;
  max-height: 120px;
  overflow-y: auto;
}
</style>
