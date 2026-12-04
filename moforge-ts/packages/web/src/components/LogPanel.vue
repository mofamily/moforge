<template>
  <section class="log-panel" :class="{ collapsed: !expanded }">
    <!-- 头部：折叠开关 / 标题 / 级别筛选 / 清空 -->
    <div class="lp-header" @click="toggle">
      <span class="lp-chevron" :class="{ open: expanded }">▸</span>
      <span class="lp-title">运行日志</span>
      <span v-if="serverLogs.length" class="lp-count">{{ serverLogs.length }}</span>

      <div class="lp-actions" @click.stop>
        <el-select
          v-if="expanded"
          v-model="levelFilter"
          size="small"
          class="lp-filter"
          placeholder="级别"
        >
          <el-option label="全部" value="all" />
          <el-option label="info" value="info" />
          <el-option label="debug" value="debug" />
          <el-option label="warn" value="warn" />
          <el-option label="error" value="error" />
        </el-select>
        <button
          v-if="expanded"
          class="lp-btn"
          title="清空本地日志（不影响后端落盘）"
          @click="clearLogs"
        >清空</button>
        <button class="lp-btn lp-toggle" :title="expanded ? '收起' : '展开'">
          {{ expanded ? '收起' : '展开' }}
        </button>
      </div>
    </div>

    <!-- 日志体：可滚动、按级别着色、自动贴底 -->
    <div v-show="expanded" ref="bodyRef" class="lp-body">
      <div v-if="filtered.length === 0" class="lp-empty">
        {{ serverLogs.length === 0 ? '暂无后端日志' : '无该级别的日志' }}
      </div>
      <div
        v-for="entry in filtered"
        :key="entry.id"
        class="lp-row"
        :class="`lvl-${entry.level}`"
      >
        <span class="lp-time">{{ fmtTime(entry.timestamp) }}</span>
        <span class="lp-badge">{{ entry.level }}</span>
        <span class="lp-msg">{{ entry.message }}</span>
      </div>
    </div>
  </section>
</template>

<script setup lang="ts">
import { ref, computed, watch, nextTick } from "vue";
import { serverLogs, clearServerLogs } from "../composables/logStore";

const expanded = ref(false);
const levelFilter = ref("all");
const bodyRef = ref<HTMLElement | null>(null);
/** 用户是否贴在底部（决定是否自动滚动） */
const stickToBottom = ref(true);

const filtered = computed(() => {
  if (levelFilter.value === "all") return serverLogs;
  return serverLogs.filter((e) => e.level === levelFilter.value);
});

function toggle() {
  expanded.value = !expanded.value;
  if (expanded.value) {
    stickToBottom.value = true;
    nextTick(scrollToBottom);
  }
}

function clearLogs() {
  clearServerLogs();
}

function fmtTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const p = (n: number) => String(n).padStart(2, "0");
  return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

function scrollToBottom() {
  const el = bodyRef.value;
  if (el) el.scrollTop = el.scrollHeight;
}

// 贴底时自动跟随；用户上滑查看历史则暂停自动滚动
watch(
  () => serverLogs.length,
  () => {
    if (expanded.value && stickToBottom.value) nextTick(scrollToBottom);
  },
);
</script>

<style scoped>
.log-panel {
  flex-shrink: 0;
  display: flex;
  flex-direction: column;
  border-top: 1px solid var(--border);
  background: var(--bg-secondary);
  color: var(--text-primary);
}
.log-panel.collapsed {
  /* 折叠态只留头部条 */
}

.lp-header {
  display: flex;
  align-items: center;
  gap: 8px;
  height: 32px;
  padding: 0 10px;
  cursor: pointer;
  user-select: none;
  background: var(--bg-tertiary);
  border-bottom: 1px solid transparent;
}
.log-panel:not(.collapsed) .lp-header {
  border-bottom-color: var(--border);
}
.lp-chevron {
  display: inline-block;
  transition: transform 0.15s ease;
  color: var(--text-muted);
  font-size: 12px;
}
.lp-chevron.open {
  transform: rotate(90deg);
}
.lp-title {
  font-size: 13px;
  font-weight: 600;
}
.lp-count {
  font-size: 11px;
  color: var(--text-muted);
  background: var(--bg-input);
  border-radius: 10px;
  padding: 0 6px;
  line-height: 18px;
}
.lp-actions {
  margin-left: auto;
  display: flex;
  align-items: center;
  gap: 6px;
}
.lp-filter {
  width: 90px;
}
.lp-btn {
  font-size: 12px;
  color: var(--text-secondary);
  background: var(--bg-input);
  border: 1px solid var(--border);
  border-radius: 4px;
  padding: 2px 8px;
  cursor: pointer;
}
.lp-btn:hover {
  color: var(--text-primary);
  border-color: var(--accent);
}

.lp-body {
  height: 220px;
  overflow-y: auto;
  padding: 6px 10px;
  font-family: var(--font-mono, "Cascadia Code", "Consolas", monospace);
  font-size: 12px;
  line-height: 1.5;
}
.lp-empty {
  color: var(--text-muted);
  text-align: center;
  padding: 20px 0;
}
.lp-row {
  display: flex;
  gap: 8px;
  padding: 1px 0;
  white-space: pre-wrap;
  word-break: break-word;
}
.lp-time {
  color: var(--text-muted);
  flex-shrink: 0;
}
.lp-badge {
  flex-shrink: 0;
  width: 44px;
  text-align: center;
  border-radius: 3px;
  font-size: 10px;
  line-height: 16px;
  align-self: flex-start;
  margin-top: 1px;
}
.lp-msg {
  flex: 1;
}
/* 级别着色（明暗主题均适配，使用自含颜色） */
.lvl-info .lp-badge { background: #2a4d6e; color: #cfe6ff; }
.lvl-debug .lp-badge { background: #4a4a4a; color: #d8d8d8; }
.lvl-warn .lp-badge { background: #6b5310; color: #ffe9b0; }
.lvl-warn .lp-msg { color: #ffd98a; }
.lvl-error .lp-badge { background: #6e2020; color: #ffd0d0; }
.lvl-error .lp-msg { color: #ff9d9d; }

.lp-body::-webkit-scrollbar { width: 8px; }
.lp-body::-webkit-scrollbar-thumb {
  background: var(--border);
  border-radius: 4px;
}
</style>
