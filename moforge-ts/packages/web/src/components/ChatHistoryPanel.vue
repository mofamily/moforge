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
        <button
          v-for="item in filtered"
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
        <div v-if="filtered.length === 0" class="chp-empty">
          {{ query.trim() ? "无匹配记录" : "暂无聊天记录" }}
        </div>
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
import { ref, computed, watch, nextTick, onMounted, onBeforeUnmount } from "vue";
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
</style>
