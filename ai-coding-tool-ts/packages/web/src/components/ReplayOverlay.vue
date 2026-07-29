<script setup lang="ts">
/**
 * ReplayOverlay —— 一键重放（§10.4 层2 重放 / §6.6）。
 *
 * 从后端读取该会话的「原始事件流」(agent_events)，在一个独立的覆盖层里按时间顺序
 * 逐条回放，配 ⏸/▶/⏩2x 播放控制与进度条。重放期间完全不触碰实时 taskStore/timeline，
 * 因此不会污染当前任务状态（等价于「屏蔽新事件」），关闭后回到实时视图即可。
 *
 * 数据源：GET /api/chat/replay-events?sessionId=  → Array<{ eventType, payload, createdAt }>
 */
import { ref, computed, onMounted, onBeforeUnmount } from "vue";

const props = defineProps<{ sessionId: string }>();
const emit = defineEmits<{ close: [void] }>();

interface RawEvent {
  eventType: string;
  payload: any;
  createdAt: string;
}

/** 回放渲染出的一行 */
interface ReplayLine {
  key: number;
  kind: "text" | "thinking" | "plan" | "step" | "tool" | "tool_end" | "file" | "warn" | "done" | "error" | "misc";
  icon: string;
  title: string;
  detail?: string;
  cls?: string;
}

const events = ref<RawEvent[]>([]);
const loading = ref(true);
const loadError = ref("");

const cursor = ref(0); // 已回放到第几条（0..events.length）
const playing = ref(false);
const speed = ref<1 | 2 | 4>(1);
const lines = ref<ReplayLine[]>([]);

// 回放期间累积的头部统计
const cost = ref<{ inputTokens: number; outputTokens: number; estimatedCostUsd: number } | null>(null);

let timer: ReturnType<typeof setTimeout> | null = null;
let lineKey = 0;
const logEl = ref<HTMLElement | null>(null);

const total = computed(() => events.value.length);
const progressPct = computed(() => (total.value ? Math.round((cursor.value / total.value) * 100) : 0));
const finished = computed(() => cursor.value >= total.value && total.value > 0);

/** 基础步进间隔（ms），按倍速缩放 */
const BASE_INTERVAL = 320;
const intervalMs = computed(() => Math.round(BASE_INTERVAL / speed.value));

function fmtCny(usd: number): string {
  const cny = usd * 7.2;
  return cny < 0.01 ? "<¥0.01" : "¥" + cny.toFixed(cny < 1 ? 3 : 2);
}

/** 把一条原始事件翻译成回放行（返回 null 表示不产生可见行，如 cost_update 只更新头部） */
function renderEvent(ev: RawEvent): ReplayLine | null {
  const p = ev.payload || {};
  switch (ev.eventType) {
    case "text":
      if (!p.content) return null;
      return { key: ++lineKey, kind: "text", icon: "💬", title: p.content };
    case "thinking":
      return { key: ++lineKey, kind: "thinking", icon: "💭", title: p.content || "(思考)", cls: "rl-thinking" };
    case "task_plan":
      return {
        key: ++lineKey,
        kind: "plan",
        icon: "📋",
        title: `生成执行计划（${(p.steps || []).length} 步）`,
        detail: (p.steps || []).map((s: any, i: number) => `${i + 1}. ${s.title || s.description || ""}`).join("\n"),
      };
    case "task_step": {
      const st = p.status || "running";
      const map: Record<string, string> = { running: "▶", completed: "✓", failed: "✗", skipped: "⤼" };
      return {
        key: ++lineKey,
        kind: "step",
        icon: map[st] || "•",
        title: `步骤 ${(p.stepIndex ?? 0) + 1} · ${st}` + (p.retryCount ? `（重试 ${p.retryCount}）` : ""),
        detail: p.detail || p.result || "",
        cls: st === "failed" ? "rl-fail" : st === "completed" ? "rl-ok" : "",
      };
    }
    case "tool_start":
      return {
        key: ++lineKey,
        kind: "tool",
        icon: "🔧",
        title: `调用工具 ${p.toolName || ""}`,
        detail: p.params ? JSON.stringify(p.params).slice(0, 300) : "",
      };
    case "tool_end": {
      const ok = p.result?.success !== false && !p.result?.error;
      return {
        key: ++lineKey,
        kind: "tool_end",
        icon: ok ? "✅" : "❌",
        title: `工具 ${p.toolName || ""} ${ok ? "完成" : "失败"}`,
        detail: (p.result?.error || p.result?.output || p.result?.content || "")?.toString().slice(0, 300),
        cls: ok ? "rl-ok" : "rl-fail",
      };
    }
    case "file_changed":
      return {
        key: ++lineKey,
        kind: "file",
        icon: "📝",
        title: `${p.operation === "create" ? "新建" : p.operation === "delete" ? "删除" : "修改"} ${p.path}  (+${p.additions || 0} -${p.deletions || 0})`,
        detail: p.diff || "",
        cls: "rl-file",
      };
    case "stuck_warning":
      return { key: ++lineKey, kind: "warn", icon: "⚠️", title: p.hint || "任务可能卡死", cls: "rl-warn" };
    case "cost_update":
      cost.value = {
        inputTokens: p.inputTokens || 0,
        outputTokens: p.outputTokens || 0,
        estimatedCostUsd: p.estimatedCostUsd || 0,
      };
      return null;
    case "task_done":
    case "done":
      return { key: ++lineKey, kind: "done", icon: "🏁", title: "任务结束" + (p.summary ? "：" + (typeof p.summary === "string" ? p.summary : "") : ""), cls: "rl-ok" };
    case "error":
      return { key: ++lineKey, kind: "error", icon: "🛑", title: p.message || "发生错误", cls: "rl-fail" };
    default:
      return null;
  }
}

function stepOnce() {
  if (cursor.value >= total.value) {
    stop();
    return;
  }
  const ev = events.value[cursor.value];
  cursor.value += 1;
  const line = renderEvent(ev);
  if (line) {
    lines.value.push(line);
    scrollToBottom();
  }
}

function scrollToBottom() {
  requestAnimationFrame(() => {
    if (logEl.value) logEl.value.scrollTop = logEl.value.scrollHeight;
  });
}

function tick() {
  if (!playing.value) return;
  stepOnce();
  if (cursor.value >= total.value) {
    playing.value = false;
    return;
  }
  timer = setTimeout(tick, intervalMs.value);
}

function play() {
  if (finished.value) restart();
  if (playing.value) return;
  playing.value = true;
  tick();
}

function pause() {
  playing.value = false;
  if (timer) { clearTimeout(timer); timer = null; }
}

function stop() {
  pause();
}

function restart() {
  pause();
  cursor.value = 0;
  lines.value = [];
  cost.value = null;
  lineKey = 0;
}

function cycleSpeed() {
  speed.value = speed.value === 1 ? 2 : speed.value === 2 ? 4 : 1;
}

/** 拖动进度条：跳到某一条，重建到该位置的所有行（快速无动画重放） */
function seekTo(idx: number) {
  pause();
  cursor.value = 0;
  lines.value = [];
  cost.value = null;
  lineKey = 0;
  while (cursor.value < idx && cursor.value < total.value) {
    const ev = events.value[cursor.value];
    cursor.value += 1;
    const line = renderEvent(ev);
    if (line) lines.value.push(line);
  }
  scrollToBottom();
}

function onSeekInput(e: Event) {
  seekTo(Number((e.target as HTMLInputElement).value));
}

async function load() {
  loading.value = true;
  loadError.value = "";
  try {
    const res = await fetch(`/api/chat/replay-events?sessionId=${encodeURIComponent(props.sessionId)}`);
    if (!res.ok) throw new Error("HTTP " + res.status);
    events.value = await res.json();
    if (!events.value.length) loadError.value = "该会话暂无可重放的事件记录。";
  } catch (e: any) {
    loadError.value = "加载事件流失败：" + (e?.message || e);
  } finally {
    loading.value = false;
  }
}

function onKey(e: KeyboardEvent) {
  if (e.key === "Escape") { emit("close"); }
  else if (e.key === " ") { e.preventDefault(); playing.value ? pause() : play(); }
}

onMounted(() => {
  load();
  window.addEventListener("keydown", onKey);
});
onBeforeUnmount(() => {
  pause();
  window.removeEventListener("keydown", onKey);
});
</script>

<template>
  <div class="replay-mask" @click.self="emit('close')">
    <div class="replay-panel">
      <div class="replay-banner">
        <span class="rb-dot" />
        重放模式 · 正在回放历史事件（不影响当前任务）
        <button class="rb-close" @click="emit('close')" title="关闭 (Esc)">✕</button>
      </div>

      <div class="replay-controls">
        <button class="rc-btn" @click="playing ? pause() : play()" :title="playing ? '暂停 (空格)' : '播放 (空格)'">
          {{ playing ? "⏸" : "▶" }}
        </button>
        <button class="rc-btn" @click="restart" title="从头开始">⏮</button>
        <button class="rc-btn speed" @click="cycleSpeed" title="切换倍速">⏩ {{ speed }}x</button>
        <input
          class="rc-seek"
          type="range"
          min="0"
          :max="total"
          :value="cursor"
          @input="onSeekInput"
        />
        <span class="rc-progress">{{ cursor }}/{{ total }} · {{ progressPct }}%</span>
        <span v-if="cost" class="rc-cost">
          {{ fmtCny(cost.estimatedCostUsd) }} · {{ ((cost.inputTokens + cost.outputTokens) / 1000).toFixed(1) }}k tok
        </span>
      </div>

      <div ref="logEl" class="replay-log">
        <div v-if="loading" class="replay-hint">加载事件流…</div>
        <div v-else-if="loadError" class="replay-hint err">{{ loadError }}</div>
        <template v-else>
          <div v-for="l in lines" :key="l.key" class="rl" :class="l.cls">
            <span class="rl-icon">{{ l.icon }}</span>
            <div class="rl-body">
              <div class="rl-title">{{ l.title }}</div>
              <pre v-if="l.detail" class="rl-detail">{{ l.detail }}</pre>
            </div>
          </div>
          <div v-if="finished" class="replay-hint done">▷ 重放结束（共 {{ total }} 个事件）</div>
          <div v-if="!lines.length && !finished" class="replay-hint">按 ▶ 或空格开始重放</div>
        </template>
      </div>
    </div>
  </div>
</template>

<style scoped>
.replay-mask {
  position: fixed;
  inset: 0;
  background: rgba(0, 0, 0, 0.55);
  display: flex;
  align-items: center;
  justify-content: center;
  z-index: 3000;
}
.replay-panel {
  width: min(860px, 92vw);
  height: min(80vh, 720px);
  background: var(--bg-primary, #121212);
  border: 1px solid var(--border, #2a2a2a);
  border-radius: 12px;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  box-shadow: 0 20px 60px rgba(0, 0, 0, 0.5);
}
.replay-banner {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 14px;
  background: linear-gradient(90deg, rgba(139, 92, 246, 0.18), rgba(59, 130, 246, 0.12));
  border-bottom: 1px solid var(--border, #2a2a2a);
  font-size: 12px;
  color: var(--text-primary);
  font-weight: 600;
}
.rb-dot {
  width: 8px; height: 8px; border-radius: 50%;
  background: #8b5cf6;
  animation: rb-blink 1.2s infinite;
}
@keyframes rb-blink { 0%,100% { opacity: 1; } 50% { opacity: 0.3; } }
.rb-close {
  margin-left: auto;
  border: none; background: transparent; cursor: pointer;
  color: var(--text-muted); font-size: 14px;
}
.rb-close:hover { color: var(--text-primary); }
.replay-controls {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 14px;
  border-bottom: 1px solid var(--border, #2a2a2a);
  background: rgba(255, 255, 255, 0.02);
}
.rc-btn {
  border: 1px solid var(--border, #2a2a2a);
  background: transparent;
  color: var(--text-primary);
  border-radius: 6px;
  min-width: 32px;
  height: 28px;
  padding: 0 8px;
  cursor: pointer;
  font-size: 13px;
}
.rc-btn:hover { border-color: var(--accent, #3b82f6); color: var(--accent, #3b82f6); }
.rc-btn.speed { font-size: 12px; }
.rc-seek { flex: 1; accent-color: var(--accent, #3b82f6); cursor: pointer; }
.rc-progress { font-size: 11px; color: var(--text-muted); font-family: var(--font-mono, monospace); white-space: nowrap; }
.rc-cost { font-size: 11px; color: var(--accent, #3b82f6); font-family: var(--font-mono, monospace); white-space: nowrap; }
.replay-log {
  flex: 1;
  overflow: auto;
  padding: 10px 14px;
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.replay-hint {
  color: var(--text-muted);
  font-size: 12px;
  text-align: center;
  padding: 20px 0;
}
.replay-hint.err { color: var(--danger, #dc2626); }
.replay-hint.done { color: var(--success, #16a34a); }
.rl {
  display: flex;
  gap: 8px;
  padding: 5px 8px;
  border-radius: 6px;
  background: var(--bg-input, #161616);
  border: 1px solid transparent;
  animation: rl-in 0.18s ease;
}
@keyframes rl-in { from { opacity: 0; transform: translateY(4px); } to { opacity: 1; transform: none; } }
.rl-icon { flex-shrink: 0; font-size: 13px; width: 18px; text-align: center; }
.rl-body { flex: 1; min-width: 0; }
.rl-title { font-size: 12px; color: var(--text-primary); line-height: 1.5; word-break: break-word; }
.rl-detail {
  margin: 4px 0 0;
  font-family: var(--font-mono, monospace);
  font-size: 11px;
  color: var(--text-secondary);
  white-space: pre-wrap;
  word-break: break-word;
  max-height: 160px;
  overflow: auto;
  background: rgba(0, 0, 0, 0.18);
  border-radius: 4px;
  padding: 4px 6px;
}
.rl.rl-thinking { background: rgba(139, 92, 246, 0.08); }
.rl.rl-thinking .rl-title { color: var(--text-muted); font-style: italic; }
.rl.rl-ok { border-color: rgba(22, 163, 74, 0.35); }
.rl.rl-fail { border-color: rgba(220, 38, 38, 0.4); }
.rl.rl-warn { background: rgba(245, 158, 11, 0.12); border-color: rgba(245, 158, 11, 0.4); }
.rl.rl-file { border-color: rgba(59, 130, 246, 0.35); }
</style>
