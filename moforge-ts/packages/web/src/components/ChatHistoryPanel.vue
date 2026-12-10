<template>
  <aside class="chat-history-panel">
    <div class="chp-header">
      <span class="chp-title">
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
          <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
        </svg>
        聊天记录
      </span>
      <button class="chp-collapse" title="收起聊天记录" @click="$emit('toggle')">×</button>
    </div>

    <div class="chp-search">
      <div class="chp-search-input">
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
          <circle cx="11" cy="11" r="7" />
          <line x1="21" y1="21" x2="16.65" y2="16.65" />
        </svg>
        <input
          v-model="query"
          type="text"
          placeholder="搜索对话..."
          @keydown.stop
        />
      </div>
      <div class="chp-mode">
        <button :class="{ active: mode === 'keyword' }" @click="mode = 'keyword'">关键词</button>
        <button :class="{ active: mode === 'semantic' }" @click="mode = 'semantic'">语义</button>
      </div>
    </div>

    <div v-if="mode === 'semantic' && semanticDegraded" class="chp-hint chp-hint-action" @click="openSemanticSettings">
      语义检索未启用（设置 → 语义检索 未配置 Embedding），已自动切换为关键词匹配。前往开启 →
    </div>
    <div v-else-if="mode === 'semantic' && semanticLoading" class="chp-hint">
      正在语义检索…
    </div>

    <div class="chp-list-wrap">
      <div ref="listRef" class="chp-list" @scroll="onListScroll">
        <!-- #1209-8：无查询时按「一问 + 其后回答」分组收起；搜索时保持扁平结果，便于逐条命中 -->
        <template v-if="!query.trim() && mode === 'keyword'">
          <div v-for="g in visibleGroups" :key="g.key" class="chp-group">
            <!-- #1210：分组头=「问」，点正文跳转到对话区对应位置；caret 单独负责折叠，互不冲突。
                 此前整个头只有 toggleGroup，导致点「问」无法定位（只有点「答」能跳）。 -->
            <div class="chp-group-head">
              <button class="chp-group-caret-btn" @click.stop="toggleGroup(g.key)" title="折叠/展开本组">
                <el-icon class="chp-group-caret" :class="{ open: !collapsedGroups[g.key] }"><ArrowRight /></el-icon>
              </button>
              <button class="chp-group-jump" @click="$emit('jump', g.head.id)" :title="g.head.content">
                <span class="chp-role">{{ roleLabel(g.head.role) }}</span>
                <span class="chp-text">{{ g.head.preview }}</span>
                <span class="chp-group-count">{{ g.items.length }} 条</span>
              </button>
            </div>
            <div v-show="!collapsedGroups[g.key]" class="chp-group-body">
              <button
                v-for="item in g.items"
                v-show="item.id !== g.head.id"
                :key="item.id"
                class="chp-item"
                :class="`role-${item.role}`"
                :title="item.content"
                @click="$emit('jump', item.id)"
              >
                <span class="chp-role">{{ roleLabel(item.role) }}</span>
                <span class="chp-text">{{ item.preview }}</span>
                <span class="chp-time">{{ item.time }}</span>
              </button>
            </div>
          </div>
          <div v-if="visibleGroups.length === 0" class="chp-empty">暂无聊天记录</div>
        </template>
        <template v-else>
          <button
            v-for="item in visibleFiltered"
            :key="item.id"
            class="chp-item"
            :class="`role-${item.role}`"
            :title="item.content"
            @click="$emit('jump', item.id)"
          >
            <span class="chp-role">{{ roleLabel(item.role) }}</span>
            <span class="chp-text">{{ item.preview }}</span>
            <span class="chp-time">{{ item.time }}</span>
          </button>
          <div v-if="visibleFiltered.length === 0" class="chp-empty">无匹配记录</div>
        </template>
        <button v-if="hasMore" class="chp-loadmore" @click="loadMore">
          加载更早记录（已显示 {{ shownCount }} / {{ totalCount }} {{ query.trim() || mode === 'semantic' ? '条' : '组' }}）
        </button>
      </div>
      <transition name="chp-fade">
        <div v-if="showListTop" class="chp-jump chp-jump-top" @click="listJumpTop" title="记录顶部">▲</div>
      </transition>
      <transition name="chp-fade">
        <div v-if="showListBottom" class="chp-jump chp-jump-bottom" @click="listJumpBottom" title="记录底部">▼</div>
      </transition>
    </div>
  </aside>
</template>

<script setup lang="ts">
/**
 * ChatHistoryPanel —— 对话区右侧精简聊天记录面板（P2-3）。
 * 职责：以「用户问题 ~10 字 / 助手回复 ~20 字」的精简形式列出当前对话全部记录，
 * 作为主对话流的快速导航；支持收起/展开（由父组件控制）、可点击锚点定位主对话流、
 * 顶部提供关键词全文搜索与语义搜索切换（语义检索后端 RAG 在 P1-5 接入）。
 *
 * 关键 props：messages（完整消息列表）、collapsed（是否收起，由父控制）。
 * 关键 emits：toggle（请求收起）、jump（点击某条，携带消息 id 供父滚动定位）。
 */
import { ref, reactive, computed, watch, nextTick, onMounted, onBeforeUnmount } from "vue";
import { ArrowRight } from "@element-plus/icons-vue";
import type { ChatMessage } from "../types/chat";
import { useSessionStore } from "../stores/session";
import { useSettingsStore } from "../stores/settings";

const props = defineProps<{
  messages: ChatMessage[];
  collapsed?: boolean;
  /** 角色过滤：传入角色数组只展示对应角色；"all" 展示全部（V3 新增） */
  roleFilter?: Array<ChatMessage["role"]> | "all";
}>();

defineEmits<{
  toggle: [];
  jump: [messageId: string];
}>();

const query = ref("");
const mode = ref<"keyword" | "semantic">("keyword");

/** P1-5 语义搜索：结果、降级标记、加载态 */
const sessionStore = useSessionStore();
const settingsStore = useSettingsStore();
/** #74：语义检索未启用提示点击 → 打开设置并直接跳到「语义检索」tab */
function openSemanticSettings() {
  settingsStore.openSettings("semantic");
}
const semanticResults = ref<Array<{ id: string; role: ChatMessage["role"]; content: string; score: number; preview: string }>>([]);
const semanticDegraded = ref(false);
const semanticLoading = ref(false);
let searchToken = 0;

/** 调用后端语义搜索接口（P1-5），失败/降级时回退关键词匹配 */
async function runSemanticSearch() {
  const q = query.value.trim();
  if (!q) {
    semanticResults.value = [];
    semanticDegraded.value = false;
    return;
  }
  const token = ++searchToken;
  semanticLoading.value = true;
  try {
    const sessionId = sessionStore.activeSessionId;
    if (!sessionId) {
      semanticDegraded.value = true;
      return;
    }
    const res = await fetch(`/api/chat/semantic-search?sessionId=${encodeURIComponent(sessionId)}&q=${encodeURIComponent(q)}&limit=15`);
    if (!res.ok) throw new Error("semantic search failed");
    const data = await res.json();
    if (token !== searchToken) return; // 已有更新的请求，丢弃旧结果
    semanticResults.value = data.results || [];
    semanticDegraded.value = !!data.degraded;
  } catch {
    // 接口异常：降级为关键词匹配
    semanticDegraded.value = true;
    semanticResults.value = [];
  } finally {
    if (token === searchToken) semanticLoading.value = false;
  }
}

// 语义模式下，查询词或模式变化即触发后端语义搜索
watch([mode, query], () => {
  if (mode.value === "semantic") runSemanticSearch();
});

/** STEP 标记符（\u2063）与空白折叠，避免流式注入的标记污染预览。 */
function cleanContent(content: string): string {
  return content.replace(/[]/g, "").replace(/\s+/g, " ").trim();
}

function roleLabel(role: ChatMessage["role"]): string {
  switch (role) {
    case "user": return "问";
    case "assistant": return "答";
    case "system": return "系";
    case "tool": return "工";
    default: return "·";
  }
}

function fmtTime(ts: number): string {
  const d = new Date(ts);
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  return `${hh}:${mm}`;
}

const rawItems = computed(() => {
  const allowed = props.roleFilter === "all" || !props.roleFilter
    ? null
    : new Set(props.roleFilter);
  const items = props.messages.slice().reverse()
    .map((m) => {
      // #50 防御：DB 旧消息 content 理论上非空，但历史数据/异常消息可能为 null/undefined
      const clean = cleanContent(m.content || "");
      if (!clean) return null;
      if (allowed && !allowed.has(m.role)) return null;
      const limit = m.role === "user" ? 10 : 20;
      return {
        id: m.id,
        role: m.role,
        content: clean,
        preview: clean.length > limit ? clean.slice(0, limit) + "…" : clean,
        time: fmtTime(m.timestamp),
      };
    })
    .filter((x): x is NonNullable<typeof x> => x !== null);
  // #217：全量建项供搜索使用；只在「无查询的展示」环节截断（#215 误把 cap 加在数据源上，导致搜索范围被砍）
  return items;
});

/** #217：无查询时展示最近 N 条（与对话区口径一致）；有查询时 filtered 基于全量 rawItems 过滤。 */
const displayItems = computed(() => {
  const cap = settingsStore.settings.historyMessageLimit || 30;
  return rawItems.value.length > cap ? rawItems.value.slice(0, cap) : rawItems.value;
});

const filtered = computed(() => {
  // P1-5 语义模式：优先使用后端语义检索结果，降级/无结果时回退关键词
  if (mode.value === "semantic") {
    const q = query.value.trim().toLowerCase();
    if (!q) return displayItems.value;
    if (semanticDegraded.value || semanticResults.value.length === 0) {
      return rawItems.value.filter((it) => it.content.toLowerCase().includes(q));
    }
    return semanticResults.value.map((r) => ({
      id: r.id,
      role: r.role,
      content: r.content,
      preview: r.preview || r.content.slice(0, 40),
      time: `相似度 ${r.score.toFixed(2)}`,
    }));
  }
  const q = query.value.trim().toLowerCase();
  if (!q) return displayItems.value;
  return rawItems.value.filter((it) => it.content.toLowerCase().includes(q));
});

// #1210：问答分组。rawItems 是「最新在前」，必须先反转为正序（旧→新）再分组：
// 遇 user 开新组、后续 assistant 归入该组——这样「问」和它真正的「答」才配对。
// 旧实现在倒序上分组，导致 assistant 单独成组、问与答错位一格（表现为「只有问没有答」）。
interface HistItem { id: string; role: ChatMessage["role"]; content: string; preview: string; time: string }
const historyPage = ref(1);
const collapsedGroups = reactive<Record<string, boolean>>({});
const groups = computed(() => {
  const chronological = [...(rawItems.value as HistItem[])].reverse();
  const out: Array<{ key: string; head: HistItem; items: HistItem[] }> = [];
  let current: { key: string; head: HistItem; items: HistItem[] } | null = null;
  for (const item of chronological) {
    if (item.role === "user" || !current) {
      current = { key: item.id, head: item, items: [item] };
      out.push(current);
    } else {
      current.items.push(item);
    }
  }
  // 面板要「最新在前」：组间反转为倒序；组内保持正序（head=问在前、答在后，符合阅读习惯）
  out.reverse();
  return out;
});
const pageSize = computed(() => settingsStore.settings.historyMessageLimit || 30);
const visibleGroups = computed(() => groups.value.slice(0, pageSize.value * historyPage.value));
const visibleFiltered = computed(() => filtered.value.slice(0, pageSize.value * historyPage.value));
const totalCount = computed(() => (query.value.trim() || mode.value === "semantic" ? filtered.value : groups.value).length);
const shownCount = computed(() => (query.value.trim() || mode.value === "semantic" ? visibleFiltered.value : visibleGroups.value).length);
const hasMore = computed(() => shownCount.value < totalCount.value);
function toggleGroup(key: string) { collapsedGroups[key] = !collapsedGroups[key]; }
function loadMore() { historyPage.value += 1; }
watch(() => sessionStore.activeSessionId, () => {
  historyPage.value = 1;
  for (const k of Object.keys(collapsedGroups)) delete collapsedGroups[k];
});

/** 聊天记录自身的跳顶/跳底（独立于对话区）：控制 .chp-list 滚动并显隐按钮 */
const listRef = ref<HTMLElement | null>(null);
const showListTop = ref(false);
const showListBottom = ref(false);
/** #40：重算按钮显隐（抽成函数，除 @scroll 外还需在挂载/内容变化/尺寸变化时调用） */
function updateListJumpState() {
  const el = listRef.value;
  if (!el) return;
  const dist = el.scrollHeight - el.scrollTop - el.clientHeight;
  showListTop.value = el.scrollTop > 80;
  showListBottom.value = dist > 80;
}
function onListScroll() {
  updateListJumpState();
}

// #40：首屏 / 内容（消息或筛选结果）变化时重算 —— 旧实现只在 @scroll 里赋值，导致按钮初始不显示
watch(filtered, () => nextTick(updateListJumpState));
onMounted(() => {
  nextTick(updateListJumpState);
  if (typeof ResizeObserver !== "undefined") {
    const ro = new ResizeObserver(() => updateListJumpState());
    if (listRef.value) ro.observe(listRef.value);
    onBeforeUnmount(() => ro.disconnect());
  }
});
function listJumpTop() {
  listRef.value?.scrollTo({ top: 0, behavior: "smooth" });
}
function listJumpBottom() {
  const el = listRef.value;
  if (el) el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
}
</script>

<style scoped>
.chat-history-panel {
  width: 240px;
  flex-shrink: 0;
  display: flex;
  flex-direction: column;
  border-left: 1px solid var(--border);
  background: var(--bg-secondary);
  overflow: hidden;
  transition: width 0.05s;
}

.chp-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 8px 10px;
  border-bottom: 1px solid var(--border);
  flex-shrink: 0;
}

.chp-title {
  display: flex;
  align-items: center;
  gap: 5px;
  font-size: 12px;
  font-weight: 600;
  color: var(--text-primary);
}

.chp-collapse {
  width: 20px;
  height: 20px;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: var(--text-muted);
  font-size: 16px;
  line-height: 1;
  cursor: pointer;
  transition: all 0.15s;
}

.chp-collapse:hover {
  background: var(--bg-input);
  color: var(--text-primary);
}

.chp-search {
  padding: 8px 10px;
  border-bottom: 1px solid var(--border);
  flex-shrink: 0;
}

.chp-search-input {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 5px 8px;
  background: var(--bg-input);
  border: 1px solid var(--border);
  border-radius: 6px;
  color: var(--text-muted);
}

.chp-search-input input {
  flex: 1;
  min-width: 0;
  border: none;
  background: transparent;
  outline: none;
  color: var(--text-primary);
  font-size: 12px;
}

.chp-mode {
  display: flex;
  gap: 4px;
  margin-top: 6px;
}

.chp-mode button {
  flex: 1;
  padding: 3px 0;
  border: 1px solid var(--border);
  border-radius: 4px;
  background: transparent;
  color: var(--text-muted);
  font-size: 11px;
  cursor: pointer;
  transition: all 0.15s;
}

.chp-mode button.active {
  background: var(--accent);
  color: #1e1e2e;
  border-color: var(--accent);
  font-weight: 600;
}

.chp-hint {
  padding: 6px 10px;
  font-size: 11px;
  line-height: 1.4;
  color: var(--text-muted);
  background: var(--bg-input);
  border-bottom: 1px solid var(--border);
}

:root .chp-list-wrap {
  position: relative;
  flex: 1;
  min-height: 0;
  display: flex;
}
.chp-list {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 6px;
}
.chp-jump {
  position: absolute;
  right: 8px;
  width: 24px;
  height: 24px;
  border-radius: 50%;
  background: var(--bg-elevated, var(--bg-input));
  border: 1px solid var(--border);
  display: flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  opacity: 0.5;
  transition: opacity 0.2s;
  z-index: 10;
  color: var(--text-secondary);
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.15);
  font-size: 11px;
}
.chp-jump:hover { opacity: 1; color: var(--accent); border-color: var(--accent); }
.chp-jump-top { top: 8px; }
.chp-jump-bottom { bottom: 8px; }
.chp-fade-enter-active, .chp-fade-leave-active { transition: opacity 0.2s; }
.chp-fade-enter-from, .chp-fade-leave-to { opacity: 0; }

.chp-item {
  display: flex;
  align-items: center;
  gap: 6px;
  width: 100%;
  padding: 6px 8px;
  margin-bottom: 4px;
  border: 1px solid transparent;
  border-radius: 6px;
  background: transparent;
  cursor: pointer;
  text-align: left;
  transition: background 0.12s, border-color 0.12s;
}

.chp-item:hover {
  background: var(--bg-input);
  border-color: var(--border);
}

.chp-role {
  flex-shrink: 0;
  width: 18px;
  height: 18px;
  border-radius: 4px;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 10px;
  font-weight: 700;
  color: #1e1e2e;
}

.role-user .chp-role { background: var(--accent); }
.role-assistant .chp-role { background: #8ab4f8; }
.role-system .chp-role { background: #f0a868; }
.role-tool .chp-role { background: #9ece6a; }

.chp-text {
  flex: 1;
  min-width: 0;
  font-size: 12px;
  color: var(--text-secondary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.chp-time {
  flex-shrink: 0;
  font-size: 10px;
  color: var(--text-muted);
  font-family: "JetBrains Mono", monospace;
}

.chp-empty {
  padding: 16px 8px;
  text-align: center;
  font-size: 12px;
  color: var(--text-muted);
}
.chp-hint-action { cursor: pointer; color: var(--accent); text-decoration: underline; }
.chp-group { border-bottom: 1px solid var(--border, #e4e7ed); }
.chp-group-head {
  display: flex; align-items: center; gap: 5px; width: 100%;
  background: var(--bg-secondary, #f5f7fa); border: none; cursor: pointer;
  padding: 5px 7px; color: var(--text-primary); text-align: left;
}
.chp-group-head:hover { background: var(--bg-hover, var(--bg-secondary, #f5f7fa)); }
/* #1210：caret 折叠按钮 + 正文跳转按钮拆分，点「问」也能定位 */
.chp-group-caret-btn {
  flex-shrink: 0; background: none; border: none; cursor: pointer;
  padding: 0 2px; color: var(--text-muted); display: inline-flex; align-items: center;
}
.chp-group-jump {
  flex: 1; min-width: 0; display: flex; align-items: center; gap: 5px;
  background: none; border: none; cursor: pointer; padding: 0;
  color: var(--text-primary); text-align: left;
}
.chp-group-jump:hover { color: var(--accent, #409eff); }
.chp-group-caret { font-size: 11px; transition: transform .15s; }
.chp-group-caret.open { transform: rotate(90deg); }
.chp-group-count { margin-left: auto; font-size: 10px; color: var(--text-muted); }
.chp-group-body { padding-left: 10px; }
.chp-loadmore {
  display: block; width: calc(100% - 12px); margin: 8px 6px; padding: 6px 0;
  border: 1px dashed var(--border, #e4e7ed); border-radius: 6px;
  background: transparent; color: var(--text-secondary); cursor: pointer; font-size: 11px;
}
</style>
