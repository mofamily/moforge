<template>
  <div class="db-viewer">
    <div class="db-toolbar">
      <div class="db-path" :title="dbPath">数据库：{{ dbPath || "~/.moforge/sessions.db" }}</div>
      <label class="db-page-size">每页
        <select v-model.number="pageSize" class="db-page-select" @change="onPageSizeChange">
          <option :value="50">50</option>
          <option :value="200">200</option>
          <option :value="500">500</option>
          <option :value="1000">1000</option>
        </select>
      </label>
      <button class="db-btn" :disabled="loading" @click="refresh">
        {{ loading ? "读取中…" : "刷新" }}
      </button>
    </div>

    <div v-if="error" class="db-error">{{ error }}</div>

    <!-- 会话残留核查：删会话前后各查一次，直接看总行数是否归零 -->
    <div class="db-check">
      <input
        v-model="sessionId"
        class="db-input"
        placeholder="粘贴会话 ID，核查该会话在各表的残留行数"
        @keyup.enter="checkSession"
      />
      <button class="db-btn" :disabled="checking || !sessionId.trim()" @click="checkSession">
        {{ checking ? "核查中…" : "核查残留" }}
      </button>
      <span v-if="checkResult" class="db-check-result" :class="{ 'is-zero': checkResult.total === 0 }">
        {{ checkResult.total === 0 ? "✓ 已无残留数据" : `仍有 ${checkResult.total} 行分布在 ${checkResult.tables.filter((t) => t.rows > 0).length} 张表` }}
      </span>
    </div>
    <div v-if="checkResult && checkResult.total > 0" class="db-check-detail">
      <span v-for="t in checkResult.tables.filter((x) => x.rows > 0)" :key="t.table">
        {{ t.label }}({{ t.table }}) {{ t.rows }} 行
      </span>
    </div>

    <div class="db-tables">
      <div
        v-for="t in tables"
        :key="t.name"
        class="db-table-row"
        :class="{ 'is-open': openTable === t.name }"
      >
        <div class="db-table-head" @click="toggleTable(t.name)">
          <span class="db-caret">{{ openTable === t.name ? "▾" : "▸" }}</span>
          <span class="db-table-name">{{ t.name }}</span>
          <span class="db-table-label">{{ t.label }}</span>
          <span class="db-table-count" :class="{ 'is-empty': t.rows === 0 }">{{ t.rows }} 行</span>
        </div>
        <div v-if="openTable === t.name" class="db-table-body">
          <div v-if="tableLoading" class="db-hint">读取中…</div>
          <div v-else-if="!tableData || !tableData.rows.length" class="db-hint">该表当前没有数据</div>
          <template v-else>
            <div class="db-scroll">
              <table class="db-grid">
                <thead>
                  <tr>
                    <th v-for="(c, ci) in columns" :key="c" :class="{ 'db-sticky-left': ci === 0 }">{{ c }}</th>
                    <th class="db-op-col db-sticky-right">操作</th>
                  </tr>
                </thead>
                <tbody>
                  <tr v-for="(row, i) in tableData.rows" :key="i">
                    <td v-for="(c, ci) in columns" :key="c" :class="{ 'db-sticky-left': ci === 0 }" :title="String(row[c] ?? '')">{{ formatCell(row[c]) }}</td>
                    <td class="db-op-col db-sticky-right"><button class="db-view-row" :disabled="rowLoading" @click="openRow(i)">查看</button></td>
                  </tr>
                </tbody>
              </table>
            </div>
            <div class="db-pager">
              <span>共 {{ tableData.total }} 行，当前 {{ tableData.offset + 1 }}–{{ tableData.offset + tableData.rows.length }}</span>
              <button class="db-btn" :disabled="tableData.offset === 0" @click="page(-1)">上一页</button>
              <button class="db-btn" :disabled="tableData.offset + tableData.limit >= tableData.total" @click="page(1)">下一页</button>
            </div>
          </template>
        </div>
      </div>
    </div>

    <!-- #1210：行完整详情（表格单元格被截断，点「查看」看完整数据） -->
    <div v-if="rowDetail" class="db-row-overlay" @click.self="rowDetail = null">
      <div class="db-row-dialog">
        <div class="db-row-dialog-head">
          <span>行详情 · {{ rowDetail.table }} · 第 {{ rowDetail.index + 1 }} 行</span>
          <button class="db-row-close" @click="rowDetail = null">✕</button>
        </div>
        <div class="db-row-dialog-body">
          <div v-if="rowLoading" class="db-hint">读取完整行中…</div>
          <div v-for="(val, key) in rowDetail.row" :key="key" class="db-row-field">
            <span class="db-row-key">{{ key }}</span>
            <pre class="db-row-val" :class="{ 'is-json': isJsonLike(val) }">{{ formatFull(val) }}</pre>
          </div>
        </div>
        <div class="db-row-dialog-foot">
          <button class="db-btn" @click="copyRowDetail">复制 JSON</button>
          <button class="db-btn" @click="rowDetail = null">关闭</button>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
/**
 * #229 数据库只读查看器。
 * 目的：用户删除会话后能**直接看见**对应行消失，不用靠界面列表推断，也不用另装 SQLite 工具。
 * 所有数据来自 /api/data（服务端只读 SELECT + 表名白名单 + 敏感列脱敏），本组件不含任何写操作。
 */
import { computed, onMounted, ref } from "vue";
import { getAuthHeaders } from "../api/auth";

interface TableInfo { name: string; label: string; rows: number; columns: number }
interface TableData { name: string; total: number; limit: number; offset: number; rows: Record<string, unknown>[] }
interface SessionCheck { total: number; tables: Array<{ table: string; label: string; rows: number }> }

const dbPath = ref("");
const tables = ref<TableInfo[]>([]);
const loading = ref(false);
const error = ref("");
const openTable = ref("");
const tableData = ref<TableData | null>(null);
/** #1211：每页行数（50/200/500/1000） */
const pageSize = ref(50);
function onPageSizeChange() { if (openTable.value) void loadTable(openTable.value, 0); }
/** #1210：行完整详情（表格单元格被截断，点击查看完整 JSON） */
const rowDetail = ref<{ table: string; index: number; row: Record<string, unknown> } | null>(null);
const rowLoading = ref(false);
/** #1211：点「查看」时再按行号取完整数据（列表已不传大 JSON 正文） */
async function openRow(i: number) {
  const name = tableData.value?.name;
  if (!name) return;
  const absOffset = (tableData.value?.offset || 0) + i;
  rowDetail.value = { table: name, index: absOffset, row: {} };
  rowLoading.value = true;
  try {
    const d = await api<{ row: Record<string, unknown> }>(`/api/data/table/${encodeURIComponent(name)}/row?offset=${absOffset}`);
    if (rowDetail.value) rowDetail.value.row = d.row;
  } catch (e) {
    if (rowDetail.value) rowDetail.value.row = { error: (e as Error).message };
  } finally { rowLoading.value = false; }
}
function isJsonLike(v: unknown): boolean {
  if (typeof v !== "string") return typeof v === "object" && v != null;
  const t = v.trim();
  if (!/^[\[{]/.test(t)) return false;
  try { JSON.parse(t); return true; } catch { return false; }
}
function formatFull(v: unknown): string {
  if (v == null) return "—";
  if (typeof v === "object") return JSON.stringify(v, null, 2);
  if (isJsonLike(v)) { try { return JSON.stringify(JSON.parse(String(v)), null, 2); } catch { /* 原样 */ } }
  return String(v);
}
async function copyRowDetail() {
  if (!rowDetail.value) return;
  try { await navigator.clipboard.writeText(JSON.stringify(rowDetail.value.row, null, 2)); } catch { /* 剪贴板不可用忽略 */ }
}
const tableLoading = ref(false);
const sessionId = ref("");
const checking = ref(false);
const checkResult = ref<SessionCheck | null>(null);

const columns = computed(() => (tableData.value?.rows.length ? Object.keys(tableData.value.rows[0]) : []));

async function api<T>(url: string): Promise<T> {
  const res = await fetch(url, { headers: { ...getAuthHeaders() } });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body.error || `请求失败（${res.status}）`);
  }
  return res.json() as Promise<T>;
}

async function refresh() {
  loading.value = true;
  error.value = "";
  try {
    const d = await api<{ path: string; tables: TableInfo[] }>("/api/data");
    dbPath.value = d.path;
    tables.value = d.tables;
    if (openTable.value) await loadTable(openTable.value, 0);
  } catch (e) {
    error.value = (e as Error).message;
  } finally {
    loading.value = false;
  }
}

async function loadTable(name: string, offset: number) {
  tableLoading.value = true;
  try {
    tableData.value = await api<TableData>(`/api/data/table/${encodeURIComponent(name)}?limit=${pageSize.value}&offset=${offset}`);
  } catch (e) {
    error.value = (e as Error).message;
    tableData.value = null;
  } finally {
    tableLoading.value = false;
  }
}

function toggleTable(name: string) {
  if (openTable.value === name) {
    openTable.value = "";
    tableData.value = null;
    return;
  }
  openTable.value = name;
  void loadTable(name, 0);
}

function page(dir: number) {
  if (!tableData.value) return;
  const next = Math.max(0, tableData.value.offset + dir * tableData.value.limit);
  void loadTable(openTable.value, next);
}

async function checkSession() {
  const id = sessionId.value.trim();
  if (!id) return;
  checking.value = true;
  error.value = "";
  try {
    checkResult.value = await api<SessionCheck>(`/api/data/session/${encodeURIComponent(id)}`);
  } catch (e) {
    error.value = (e as Error).message;
    checkResult.value = null;
  } finally {
    checking.value = false;
  }
}

function formatCell(v: unknown): string {
  if (v == null) return "—";
  if (typeof v === "object") return JSON.stringify(v);
  const s = String(v);
  // #1211：后端已对长文本给占位标记，这里不再二次截断；列表仍限制显示宽度（CSS ellipsis），完整值在 title/详情
  return s.length > 200 ? s.slice(0, 200) + "…" : s;
}

onMounted(refresh);
</script>

<style scoped>
.db-viewer { display: flex; flex-direction: column; gap: 12px; }
.db-toolbar { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
.db-path { font-size: 12px; color: var(--text-muted); font-family: var(--font-mono, monospace); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.db-btn { height: 30px; padding: 0 12px; background: var(--bg-input); color: var(--text-primary); border: 1px solid var(--border); border-radius: 6px; cursor: pointer; font-size: 12px; white-space: nowrap; }
.db-btn:hover:not(:disabled) { border-color: var(--accent); color: var(--accent); }
.db-btn:disabled { opacity: .45; cursor: default; }
.db-error { padding: 8px 10px; background: rgba(224, 68, 94, .08); border: 1px solid var(--danger); border-radius: 6px; color: var(--danger); font-size: 12px; }
.db-check { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
.db-input { flex: 1; min-width: 220px; height: 30px; padding: 0 10px; background: var(--bg-input); border: 1px solid var(--border); border-radius: 6px; color: var(--text-primary); font-size: 12px; font-family: var(--font-mono, monospace); outline: none; }
.db-input:focus { border-color: var(--accent); }
.db-check-result { font-size: 12px; color: var(--warning); }
.db-check-result.is-zero { color: var(--success); }
.db-check-detail { display: flex; gap: 10px; flex-wrap: wrap; font-size: 11px; color: var(--text-muted); }
.db-tables { border: 1px solid var(--border); border-radius: 8px; overflow: hidden; }
.db-table-row + .db-table-row { border-top: 1px solid var(--border); }
.db-table-head { display: flex; align-items: center; gap: 10px; padding: 8px 12px; cursor: pointer; font-size: 12px; background: var(--bg-secondary); }
.db-table-head:hover { background: var(--bg-input); }
.db-caret { width: 12px; color: var(--text-muted); }
.db-table-name { font-family: var(--font-mono, monospace); color: var(--text-primary); font-weight: 600; min-width: 150px; }
.db-table-label { color: var(--text-muted); flex: 1; }
.db-table-count { color: var(--accent); font-variant-numeric: tabular-nums; }
.db-table-count.is-empty { color: var(--text-muted); }
.db-table-body { padding: 10px 12px; }
.db-hint { font-size: 12px; color: var(--text-muted); padding: 6px 0; }
.db-page-size { display: flex; align-items: center; gap: 6px; font-size: 11px; color: var(--text-secondary); }
.db-page-select {
  padding: 3px 6px; font-size: 11px; background: var(--bg-input); color: var(--text-primary);
  border: 1px solid var(--border); border-radius: 4px; cursor: pointer;
}
.db-sticky-left { position: sticky; left: 0; z-index: 2; background: var(--bg-primary); }
.db-sticky-right { position: sticky; right: 0; z-index: 2; background: var(--bg-primary); }
.db-grid th.db-sticky-left, .db-grid th.db-sticky-right { z-index: 3; background: var(--bg-input); }
.db-row-val.is-json { color: var(--accent); }

.db-op-col { width: 52px; }
.db-view-row {
  padding: 2px 7px; font-size: 11px; color: var(--accent); background: transparent;
  border: 1px solid var(--border); border-radius: 4px; cursor: pointer;
}
.db-view-row:hover { background: var(--accent); color: #fff; }
.db-row-overlay {
  position: fixed; inset: 0; background: rgba(0,0,0,.6); z-index: 300;
  display: flex; align-items: center; justify-content: center; padding: 24px;
}
.db-row-dialog {
  width: min(720px, 92vw); max-height: 86vh; display: flex; flex-direction: column;
  background: var(--bg-primary); border: 1px solid var(--border); border-radius: 12px; overflow: hidden;
}
.db-row-dialog-head {
  display: flex; align-items: center; justify-content: space-between;
  padding: 12px 16px; border-bottom: 1px solid var(--border); font-weight: 600; font-size: 13px;
}
.db-row-close { background: transparent; border: none; color: var(--text-muted); cursor: pointer; font-size: 14px; }
.db-row-dialog-body { flex: 1; overflow-y: auto; padding: 12px 16px; }
.db-row-field { margin-bottom: 12px; }
.db-row-key { display: block; font-size: 11px; color: var(--text-muted); margin-bottom: 4px; }
.db-row-val {
  margin: 0; padding: 8px; background: var(--bg-secondary); border-radius: 6px;
  font-size: 11px; font-family: var(--font-mono, monospace); white-space: pre-wrap; word-break: break-all;
}
.db-row-dialog-foot {
  display: flex; justify-content: flex-end; gap: 8px;
  padding: 10px 16px; border-top: 1px solid var(--border);
}

.db-scroll { max-height: 320px; overflow: auto; border: 1px solid var(--border); border-radius: 6px; }
.db-grid { border-collapse: collapse; width: 100%; font-size: 11px; font-family: var(--font-mono, monospace); }
.db-grid th, .db-grid td { text-align: left; padding: 5px 8px; border-bottom: 1px solid var(--border); white-space: nowrap; max-width: 320px; overflow: hidden; text-overflow: ellipsis; }
.db-grid th { position: sticky; top: 0; background: var(--bg-input); color: var(--text-secondary); font-weight: 600; }
.db-grid td { color: var(--text-primary); }
.db-pager { display: flex; align-items: center; justify-content: flex-end; gap: 8px; margin-top: 8px; font-size: 11px; color: var(--text-muted); }
</style>
