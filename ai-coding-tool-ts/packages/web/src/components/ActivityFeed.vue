<template>
  <div class="activity-feed">
    <div v-if="items.length === 0" class="feed-empty">
      <span>暂无通知</span>
    </div>
    <div v-for="item in items" :key="item.id" class="feed-item" :class="item.type">
      <div class="feed-dot" :class="item.type" />
      <div class="feed-content">
        <div class="feed-title">{{ item.title }}</div>
        <div class="feed-desc">{{ item.description }}</div>
        <div class="feed-time">{{ formatTime(item.timestamp) }}</div>
        <button v-if="item.action" class="feed-action" @click="$emit('action', item.id)">
          {{ item.action.label }}
        </button>
      </div>
      <button class="feed-dismiss" title="忽略" @click="$emit('dismiss', item.id)">
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
      </button>
    </div>
  </div>
</template>

<script setup lang="ts">
/**
 * 通知/活动流组件 — 列出系统通知条目，支持点击行动按钮与忽略。
 *
 * props：
 * - items: ActivityItem[] 通知列表。
 * emits：
 * - action 点击条目行动按钮（携带 id）。
 * - dismiss 点击忽略按钮（携带 id）。
 */
export interface ActivityItem {
  /** 通知唯一 id */
  id: string;
  /** 通知类型（决定圆点颜色） */
  type: "info" | "success" | "warning";
  /** 标题 */
  title: string;
  /** 描述 */
  description: string;
  /** 可选的行动按钮（标签 + 跳转 url） */
  action?: { label: string; url: string };
  /** 时间戳（毫秒） */
  timestamp: number;
}

defineProps<{ items: ActivityItem[] }>();
defineEmits<{ action: [id: string]; dismiss: [id: string] }>();

/** 将时间戳格式化为「刚刚 / N 分钟前 / N 小时前 / 月/日」 */
function formatTime(ts: number) {
  const d = new Date(ts);
  const now = new Date();
  const diff = now.getTime() - d.getTime();
  if (diff < 60000) return "刚刚";
  if (diff < 3600000) return `${Math.floor(diff / 60000)} 分钟前`;
  if (diff < 86400000) return `${Math.floor(diff / 3600000)} 小时前`;
  return `${d.getMonth() + 1}/${d.getDate()}`;
}
</script>

<style scoped>
.activity-feed {
  padding: 8px 12px;
  height: 100%;
  overflow-y: auto;
}

.feed-empty {
  text-align: center;
  padding: 32px 0;
  color: var(--text-muted);
  font-size: 13px;
}

.feed-item {
  display: flex;
  gap: 10px;
  padding: 10px 0;
  border-bottom: 1px solid var(--border);
}

.feed-item:last-child {
  border-bottom: none;
}

.feed-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  margin-top: 4px;
  flex-shrink: 0;
}

.feed-dot.info { background: var(--accent); }
.feed-dot.success { background: var(--success); }
.feed-dot.warning { background: var(--warning); }

.feed-content {
  flex: 1;
  min-width: 0;
}

.feed-title {
  font-size: 13px;
  font-weight: 600;
  color: var(--text-primary);
  margin-bottom: 2px;
}

.feed-desc {
  font-size: 12px;
  color: var(--text-muted);
  line-height: 1.4;
}

.feed-time {
  font-size: 11px;
  color: var(--text-muted);
  margin-top: 4px;
}

.feed-action {
  margin-top: 6px;
  padding: 3px 10px;
  border-radius: var(--radius);
  border: 1px solid var(--border);
  background: transparent;
  color: var(--accent);
  font-size: 12px;
  cursor: pointer;
  transition: background 0.15s;
}

.feed-action:hover {
  background: var(--bg-input);
}

.feed-dismiss {
  width: 20px;
  height: 20px;
  border: none;
  background: transparent;
  color: var(--text-muted);
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: 4px;
  flex-shrink: 0;
  margin-top: 2px;
  opacity: 0;
  transition: opacity 0.1s;
}

.feed-item:hover .feed-dismiss {
  opacity: 1;
}

.feed-dismiss:hover {
  color: var(--text-primary);
  background: var(--bg-input);
}
</style>
