<template>
  <div class="rag-viewer">
    <div class="rv-header">
      <h4>向量库（zvec RAG）</h4>
      <div class="rv-actions">
        <button class="rv-btn" @click="indexCodebase(false)" :disabled="busy">增量索引</button>
        <button class="rv-btn" @click="indexCodebase(true)" :disabled="busy">重建索引</button>
        <button class="rv-btn" @click="loadCollections" :disabled="loading">刷新</button>
      </div>
    </div>

    <div v-if="loading" class="rv-hint">加载中…</div>
    <div v-else-if="collections.length === 0" class="rv-hint">
      暂无向量集合。在「设置 → 语义检索」启用并配置 Embedding 后，索引代码库即可在此查看集合与文档。
    </div>
    <div v-else class="rv-body">
      <div class="rv-list">
        <div
          v-for="c in collections"
          :key="c.name"
          class="rv-col"
          :class="{ active: selected === c.name }"
          @click="selectCollection(c.name)"
        >
          <span class="rv-col-name">{{ c.name }}</span>
          <span class="rv-col-count">{{ c.docCount }}</span>
        </div>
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
import { ref, onMounted } from "vue";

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
const documents = ref<RagDocument[]>([]);
const selected = ref<string>("");
const loading = ref(false);
const docLoading = ref(false);
const busy = ref(false);

async function loadCollections() {
  loading.value = true;
  try {
    const res = await fetch("/api/rag/collections");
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
    const res = await fetch(`/api/rag/collections/${encodeURIComponent(name)}/documents?limit=100`);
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
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ full }),
    });
    if (res.ok) {
      await loadCollections();
    } else {
      const e = await res.json().catch(() => ({}));
      console.warn("[RagViewer] 索引失败:", e.error || "未知错误");
    }
  } catch {
    // 忽略：索引为后台耗时任务，失败不影响当前浏览
  } finally {
    busy.value = false;
  }
}

onMounted(loadCollections);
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
