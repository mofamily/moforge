<template>
  <div class="memory-panel">
    <div class="mp-header">
      <h4>记忆中心</h4>
      <div class="mp-actions">
        <button class="mp-btn" @click="loadProfile" title="刷新">⟳</button>
        <button class="mp-btn" @click="exportProfile" title="导出 JSON">⬇</button>
        <button class="mp-btn" @click="triggerImport" title="导入 JSON">⬆</button>
        <input ref="importInput" type="file" accept=".json" style="display:none" @change="onImportFile" />
        <button class="mp-btn mp-danger" @click="clearProfile" title="清空全部记忆">🗑</button>
      </div>
    </div>

    <div class="mp-body">
      <div v-if="loading" class="mp-hint">加载中…</div>
      <template v-else>
        <div v-if="loadError" class="mp-error">
          <span>读取记忆失败：{{ loadError }}</span>
          <button @click="loadProfile">重试</button>
        </div>

        <div class="mp-summary">
          <div class="mp-summary-title">Agent 记住了什么</div>
          <div class="mp-stats">
            <div class="mp-stat"><b>{{ summary.memoryCount || 0 }}</b><span>条提炼记忆</span></div>
            <div class="mp-stat"><b>{{ summary.sessions || 0 }}</b><span>个产生记忆的会话</span></div>
            <div class="mp-stat"><b>{{ scopes.projects?.count || 0 }}</b><span>个项目画像</span></div>
            <div class="mp-stat"><b>{{ summary.snapshotCount || 0 }}</b><span>条对话快照</span></div>
          </div>
          <div class="mp-sub">最近更新 {{ fmtFull(summary.newest) }}</div>
          <div v-if="!summary.total" class="mp-guide">
            还没有记忆。正常对话后 Agent 会自动提炼偏好、记录关注的话题；也可以点右上角 ⬆ 导入已有的 JSON。
          </div>

          <div class="mp-sub-title">提炼出的偏好与反馈</div>
          <ul v-if="displayPreferences.length" class="mp-pref">
            <li v-for="(p, i) in displayPreferences" :key="i">{{ p }}</li>
          </ul>
          <div v-else class="mp-inline-hint">暂无提炼结果；对话中表达偏好后会自动沉淀到这里。</div>

          <div class="mp-sub-title">最近提问记录（对话快照）</div>
          <div v-if="summary.recentTopics?.length" class="mp-chips">
            <span v-for="(t, i) in summary.recentTopics" :key="i" class="mp-chip" :title="t">{{ t }}</span>
          </div>
          <div v-else class="mp-inline-hint">暂无提问记录。</div>

          <div v-if="kindPills.length" class="mp-kinds">
            <span v-for="k in kindPills" :key="k.kind" class="mp-kind-pill">{{ kindLabel(k.kind) }} {{ k.count }}</span>
          </div>
          <div class="mp-note">「对话快照」是提问原文，只用于回顾你关注过什么，不等于 Agent 提炼出的偏好。</div>
        </div>

        <div class="mp-sub-title mp-block-title">记忆分层</div>
        <div class="mp-scopes">
          <div class="mp-scope">
            <div class="mp-scope-head"><b>全局记忆</b><span>{{ scopes.global?.count || 0 }} 条（全部条目）</span></div>
            <div class="mp-scope-desc">全部记忆条目总数（含对话快照）；上方「提炼记忆」仅统计偏好 / 规划推理 / 中断反馈三类提炼结果，口径不同、勿直接对比。</div>
          </div>
          <div class="mp-scope">
            <div class="mp-scope-head"><b>项目记忆</b><span>{{ scopes.projects?.count || 0 }} 个项目</span></div>
            <div class="mp-scope-desc">按工作区路径隔离的目录画像（技术栈 / 约定），不写入项目仓库。</div>
            <div v-if="!scopes.projects?.count" class="mp-scope-empty">暂无项目画像；在当前工作区执行任务后会自动生成。</div>
            <button v-else class="mp-link" @click="projectOpen = !projectOpen">
              {{ projectOpen ? "收起项目列表" : "展开项目列表" }}
            </button>
            <div v-if="projectOpen" class="mp-projects">
              <div v-for="p in scopes.projects.items" :key="p.id" class="mp-project">
                <div class="mp-project-name">{{ p.name }} <span class="mp-src-tag">来自路径</span></div>
                <div class="mp-project-path">{{ p.projectPath }}</div>
                <div class="mp-project-meta">{{ p.entries }} 条画像 · {{ fmtFull(p.updatedAt) }}</div>
                <div v-if="p.techStack?.length" class="mp-chips">
                  <span v-for="(t, i) in p.techStack" :key="i" class="mp-chip">{{ t }}</span>
                </div>
              </div>
            </div>
          </div>
          <div class="mp-scope">
            <div class="mp-scope-head"><b>会话向量集合</b><span>{{ scopes.sessions?.count || 0 }} 个集合</span></div>
            <div class="mp-scope-desc">按会话隔离的向量轮次（语义检索的物理集合），共 {{ scopes.sessions?.docs || 0 }} 个文档；与会话数（产生记忆的会话）是两个口径。</div>
          </div>
        </div>

        <div class="mp-sub-title mp-block-title">记忆如何被使用</div>
        <details class="mp-tech-details">
          <summary>技术细节：记忆链路与向量集合（开发者向，默认收起）</summary>
          <div class="mp-pipeline">
          <div class="mp-chain">
            <span>写入记忆</span><i>→</i><span>向量化入库</span><i>→</i><span>语义检索召回</span><i>→</i><span>注入 LLM 上下文</span>
          </div>
          <div class="mp-pipeline-state">
            当前：<b>{{ pipeline.embeddingEnabled ? "向量检索已启用" : "结构化关键词兜底" }}</b>。
            {{ pipeline.embeddingEnabled
              ? "用户画像与历史轮次走向量召回，命中项拼进 system prompt 与上下文消息。"
              : "Embedding 未启用，记忆仍由 SQLite 结构化表召回，不会失效。" }}
          </div>
          <div v-if="pipeline.collections?.length" class="mp-collections">
            <span v-for="c in pipeline.collections" :key="c.name" class="mp-col" :class="'cat-' + c.category">
              {{ c.label }} · {{ c.name }} ({{ c.docCount }})
            </span>
          </div>
          <div v-else class="mp-inline-hint">尚无向量集合；在「语义检索」启用 Embedding 后自动生成。</div>
          </div>
        </details>

        <div class="mp-sub-title mp-block-title">本轮召回</div>
        <div class="mp-recall">
          <div class="mp-recall-num">已引用 <b>{{ recallTurns }}</b> 轮历史</div>
          <div class="mp-scope-desc">
            命中项以「[历史参考，轮次 N]」注入上下文；用户画像命中项拼进 system prompt。数值来自本轮 context_info，随对话实时刷新。
          </div>
        </div>

        <div class="mp-sub-title mp-block-title">记忆行为</div>
        <div class="mp-behavior">
          <div class="mp-behavior-row">
            <span>全局记忆（读取 + 沉淀）</span>
            <el-switch :model-value="behavior.globalEnabled" :disabled="behaviorSaving || !!loadError" @change="toggleBehavior" />
          </div>
          <div class="mp-scope-desc">
            关闭后 Agent 不再读取、也不再写入跨会话记忆；已有记录保留，可随时重新开启。项目画像按工作区自动记录，不写入项目仓库。
          </div>
          <div v-if="behavior.updatedAt" class="mp-sub">上次调整 {{ fmtFull(behavior.updatedAt) }}</div>
          <div v-if="!behavior.globalEnabled" class="mp-behavior-off">全局记忆已关闭，概览中的记录不会被更新或用于回答。</div>
        </div>

        <button class="mp-detail-toggle" @click="detailOpen = !detailOpen">
          {{ detailOpen ? "收起明细" : "查看全部 " + entries.length + " 条明细" }}
        </button>
        <div v-if="detailOpen" class="mp-detail">
          <div class="mp-filters">
            <button v-for="f in filters" :key="f.key" class="mp-filter" :class="{ on: kindFilter === f.key }" @click="kindFilter = f.key">
              {{ f.label }}
            </button>
          </div>
          <div v-if="!filteredEntries.length" class="mp-hint">该类型暂无记录。</div>
          <div v-else class="mp-list">
            <div v-for="(e, i) in filteredEntries" :key="i" class="mp-entry">
              <div class="mp-entry-head">
                <span class="mp-kind" :class="'k-' + e.kind">{{ kindLabel(e.kind) }}</span>
                <span class="mp-time" :title="fmtFull(e.timestamp)">{{ fmtTime(e.timestamp) }}</span>
              </div>
              <div class="mp-text">{{ e.text }}</div>
            </div>
          </div>
        </div>
      </template>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, onMounted } from "vue";
import { ElMessage, ElMessageBox } from "element-plus";
import { sharedMemoryRecall } from "../composables/useAgent";

/**
 * 记忆中心（#219 / #220）：一次请求拿到「明细 + 概览 + 行为状态」，默认展示聚合摘要。
 * 概览是服务端实时聚合视图（单一数据源，不落库），明细按需展开并按类型过滤；
 * 使用者不必逐条翻记录才能知道 Agent 记住了什么。
 */
interface UserProfileEntry {
  kind: string;
  text: string;
  sessionId?: string;
  timestamp?: number;
}

const entries = ref<UserProfileEntry[]>([]);
const overview = ref<any>({});
const loading = ref(false);
const loadError = ref("");
const importInput = ref<HTMLInputElement>();
const detailOpen = ref(false);
const projectOpen = ref(false);
const kindFilter = ref<string>("all");
const behavior = ref<{ globalEnabled: boolean; updatedAt: number | null }>({
  globalEnabled: true,
  updatedAt: null,
});
const behaviorSaving = ref(false);

/** #220：本轮实际召回轮数，来自 useAgent 的共享 context_info 状态。 */
const recallTurns = computed(() => Number(sharedMemoryRecall.value?.retrievedTurns) || 0);

const summary = computed(() => overview.value?.summary || {
  total: 0, memoryCount: 0, snapshotCount: 0, byKind: {}, sessions: 0,
  newest: null, topPreferences: [], recentTopics: [],
});
const scopes = computed(() => overview.value?.scopes || {
  global: { count: 0 }, projects: { count: 0, items: [] }, sessions: { count: 0, docs: 0 },
});
const pipeline = computed(() => overview.value?.pipeline || {
  embeddingEnabled: false, collections: [],
});
const kindPills = computed(() =>
  Object.entries(summary.value.byKind || {}).map(([kind, count]) => ({ kind, count: Number(count) })),
);

/** 授权态 / 确认态不是偏好：按关键词前缀过滤（「用户已授权…」「已确认」「好的」「收到」等），避免混入偏好区 */
const AUTH_STATE_RE = /^(用户已授权|已确认|已同意|好的|收到|明白|OK)/;
const displayPreferences = computed(() =>
  (summary.value.topPreferences || []).filter((p: string) => !AUTH_STATE_RE.test(String(p).trim())),
);
const filters = [
  { key: "all", label: "全部" },
  { key: "preference", label: "偏好" },
  { key: "user_question", label: "对话快照" },
  { key: "interrupt_feedback", label: "中断反馈" },
  { key: "planner_thinking", label: "规划推理" },
  { key: "other", label: "其他" },
];
const filteredEntries = computed(() => {
  if (kindFilter.value === "all") return entries.value;
  const known = ["preference", "user_question", "interrupt_feedback", "planner_thinking"];
  if (kindFilter.value === "other") return entries.value.filter((e) => !known.includes(e.kind));
  return entries.value.filter((e) => e.kind === kindFilter.value);
});

async function loadProfile() {
  loading.value = true;
  loadError.value = "";
  try {
    const res = await fetch("/api/memory/profile");
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    entries.value = data.entries || [];
    overview.value = {
      summary: data.summary,
      scopes: data.scopes,
      pipeline: data.pipeline,
    };
    if (data.behavior) behavior.value = data.behavior;
  } catch (e) {
    loadError.value = e instanceof Error ? e.message : String(e);
  } finally {
    loading.value = false;
  }
}

/** #220：即时生效应落盘（server 端门禁拦截读写，非仅隐藏 UI）。 */
async function toggleBehavior(v: unknown) {
  behaviorSaving.value = true;
  const enabled = !!v;
  try {
    const res = await fetch("/api/memory/behavior", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ enabled }),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    behavior.value = await res.json();
    ElMessage.success(enabled ? "全局记忆已开启" : "全局记忆已关闭（不再读取或沉淀）");
  } catch {
    behavior.value = { ...behavior.value, globalEnabled: !enabled };
    ElMessage.error("记忆行为设置失败，请重试");
  } finally {
    behaviorSaving.value = false;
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
    return;
  }
  try {
    const res = await fetch("/api/memory/profile", { method: "DELETE" });
    if (res.ok) {
      ElMessage.success("已清空");
      await loadProfile();
    }
  } catch {
    ElMessage.error("清空失败");
  }
}

function kindLabel(kind: string): string {
  switch (kind) {
    case "planner_thinking": return "规划推理";
    case "interrupt_feedback": return "中断反馈";
    case "preference": return "偏好";
    case "user_question": return "对话快照";
    default: return kind || "其他";
  }
}

/** 明细用短格式，完整年份放 title；概览用完整格式，避免跨年记录被误读。 */
function fmtFull(ts?: number | null): string {
  if (!ts) return "暂无";
  const d = new Date(Number(ts));
  if (Number.isNaN(d.getTime())) return "暂无";
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}
function fmtTime(ts?: number | null): string {
  if (!ts) return "暂无";
  const d = new Date(Number(ts));
  if (Number.isNaN(d.getTime())) return "暂无";
  return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

onMounted(loadProfile);
</script>

<style scoped>
.memory-panel { display: flex; flex-direction: column; height: 100%; max-height: 72vh; min-height: 260px; overflow: hidden; }
.mp-header {
  display: flex; align-items: center; justify-content: space-between;
  padding: 8px 12px; border-bottom: 1px solid var(--border);
}
.mp-header h4 { margin: 0; font-size: 13px; color: var(--text-primary); }
.mp-actions { display: flex; gap: 4px; }
.mp-btn {
  width: 26px; height: 26px; border: 1px solid var(--border);
  border-radius: var(--radius); background: var(--bg-input);
  color: var(--text-secondary); cursor: pointer; font-size: 13px;
  display: flex; align-items: center; justify-content: center;
}
.mp-btn:hover { border-color: var(--accent); color: var(--accent); }
.mp-btn.mp-danger:hover { border-color: var(--danger, #f38ba8); color: var(--danger, #f38ba8); }
.mp-body { flex: 1; overflow-y: auto; padding: 10px 12px; }
.mp-hint { font-size: 12px; color: var(--text-muted); text-align: center; padding: 20px 0; }
.mp-inline-hint { font-size: 12px; color: var(--text-muted); padding: 4px 0 8px; }
.mp-error {
  display: flex; align-items: center; justify-content: space-between; gap: 8px;
  font-size: 12px; color: var(--danger, #f38ba8); border: 1px solid var(--danger, #f38ba8);
  border-radius: var(--radius); padding: 8px 10px; margin-bottom: 10px;
}
.mp-error button { background: none; border: none; color: var(--accent); cursor: pointer; font-size: 12px; }
.mp-summary {
  border: 1px solid var(--border); border-radius: var(--radius);
  background: var(--bg-input); padding: 12px; margin-bottom: 14px;
}
.mp-summary-title { font-size: 14px; font-weight: 600; color: var(--text-primary); margin-bottom: 10px; }
.mp-stats { display: grid; grid-template-columns: repeat(auto-fit, minmax(76px, 1fr)); gap: 8px; }
.mp-stat { display: flex; flex-direction: column; gap: 2px; }
.mp-stat b { font-size: 20px; color: var(--accent); font-weight: 600; }
.mp-stat span { font-size: 11px; color: var(--text-muted); }
.mp-sub { font-size: 11px; color: var(--text-muted); margin-top: 8px; }
.mp-guide { font-size: 12px; color: var(--text-secondary); line-height: 1.6; margin-top: 8px; border-left: 2px solid var(--accent); padding-left: 8px; }
.mp-note { font-size: 11px; color: var(--text-muted); line-height: 1.6; margin-top: 10px; }
.mp-sub-title { font-size: 12px; font-weight: 600; color: var(--text-secondary); margin: 14px 0 6px; }
.mp-block-title { font-size: 13px; color: var(--text-primary); margin: 16px 0 8px; }
.mp-pref { margin: 0; padding-left: 18px; display: flex; flex-direction: column; gap: 5px; }
.mp-pref li { font-size: 12px; color: var(--text-secondary); line-height: 1.5; }
.mp-chips { display: flex; flex-wrap: wrap; gap: 6px; }
.mp-chip {
  font-size: 11px; color: var(--text-secondary); background: var(--bg-input);
  border: 1px solid var(--border); border-radius: 10px; padding: 2px 8px;
  max-width: 240px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.mp-kinds { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 12px; }
.mp-kind-pill { font-size: 10px; color: var(--text-muted); background: var(--bg-input); border-radius: 8px; padding: 2px 7px; }
.mp-scopes { display: flex; flex-direction: column; gap: 8px; }
.mp-scope { border: 1px solid var(--border); border-radius: var(--radius); padding: 9px 11px; }
.mp-scope-head { display: flex; justify-content: space-between; font-size: 12px; color: var(--text-primary); }
.mp-scope-head span { color: var(--accent); }
.mp-scope-desc { font-size: 11px; color: var(--text-muted); line-height: 1.6; margin-top: 4px; }
.mp-scope-empty { font-size: 11px; color: var(--text-muted); margin-top: 4px; }
.mp-link { background: none; border: none; color: var(--accent); font-size: 11px; cursor: pointer; padding: 6px 0 0; }
.mp-projects { margin-top: 8px; display: flex; flex-direction: column; gap: 8px; }
.mp-project { border-top: 1px solid var(--border); padding-top: 8px; }
.mp-project-name { font-size: 12px; color: var(--text-primary); }
.mp-project-path { font-size: 10px; color: var(--text-muted); word-break: break-all; }
.mp-project-meta { font-size: 10px; color: var(--text-muted); margin: 3px 0 6px; }
.mp-src-tag { font-size: 10px; font-weight: 600; color: var(--accent); background: rgba(var(--accent-rgb), 0.12); padding: 1px 6px; border-radius: 4px; margin-left: 6px; }
.mp-tech-details { border: 1px solid var(--border); border-radius: 8px; background: var(--bg-input); }
.mp-tech-details summary { cursor: pointer; font-size: 12px; font-weight: 600; color: var(--text-secondary); padding: 8px 10px; user-select: none; }
.mp-tech-details summary:hover { color: var(--accent); }
.mp-tech-details[open] summary { border-bottom: 1px dashed var(--border); }
.mp-tech-details .mp-pipeline { padding: 8px 10px 10px; }
.mp-pipeline, .mp-recall, .mp-behavior { border: 1px solid var(--border); border-radius: var(--radius); padding: 10px 11px; }
.mp-chain { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; font-size: 11px; color: var(--text-secondary); }
.mp-chain i { color: var(--accent); font-style: normal; }
.mp-pipeline-state { font-size: 11px; color: var(--text-muted); line-height: 1.6; margin-top: 8px; }
.mp-collections { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 8px; }
.mp-col { font-size: 10px; border-radius: 8px; padding: 2px 7px; word-break: break-all; }
.mp-col.cat-profile { color: #1a7f37; background: rgba(26, 127, 55, 0.12); }
.mp-col.cat-session { color: var(--accent); background: rgba(137, 180, 250, 0.15); }
.mp-col.cat-task { color: #9a6700; background: rgba(154, 103, 0, 0.14); }
.mp-col.cat-code { color: var(--text-muted); background: var(--bg-input); }
.mp-recall-num { font-size: 13px; color: var(--text-primary); }
.mp-recall-num b { color: var(--accent); font-size: 18px; }
.mp-behavior-row { display: flex; align-items: center; justify-content: space-between; font-size: 12px; color: var(--text-primary); }
.mp-behavior-off { font-size: 11px; color: #9a6700; margin-top: 6px; }
.mp-detail-toggle {
  width: 100%; margin-top: 14px; height: 30px; cursor: pointer;
  border: 1px solid var(--border); border-radius: var(--radius);
  background: var(--bg-input); color: var(--text-secondary); font-size: 12px;
}
.mp-detail-toggle:hover { border-color: var(--accent); color: var(--accent); }
.mp-detail { margin-top: 10px; }
.mp-filters { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 10px; }
.mp-filter {
  font-size: 11px; cursor: pointer; border: 1px solid var(--border);
  border-radius: 10px; padding: 3px 9px; background: var(--bg-input); color: var(--text-secondary);
}
.mp-filter.on { border-color: var(--accent); color: var(--accent); }
.mp-list { display: flex; flex-direction: column; gap: 8px; }
.mp-entry { border: 1px solid var(--border); border-radius: var(--radius); padding: 8px 10px; background: var(--bg-input); }
.mp-entry-head { display: flex; align-items: center; gap: 6px; margin-bottom: 4px; }
.mp-kind { font-size: 10px; padding: 1px 6px; border-radius: 8px; font-weight: 600; }
.mp-kind.k-planner_thinking { background: rgba(137, 180, 250, 0.15); color: var(--accent); }
.mp-kind.k-interrupt_feedback { background: rgba(249, 226, 175, 0.15); color: #f9e2af; }
.mp-kind.k-preference { background: rgba(166, 227, 161, 0.15); color: var(--success, #a6e3a1); }
.mp-kind.k-user_question { background: rgba(137, 180, 250, 0.12); color: #89b4fa; }
.mp-time { font-size: 10px; color: var(--text-muted); margin-left: auto; cursor: help; }
.mp-text {
  font-size: 12px; color: var(--text-secondary); line-height: 1.5;
  white-space: pre-wrap; word-break: break-word; max-height: 100px; overflow-y: auto;
}
</style>
