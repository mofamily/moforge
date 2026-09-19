<template>
  <div v-if="list.length" class="mq-panel" :class="{ collapsed: collapsed }">
    <div class="mq-head" @click="collapsed = !collapsed">
      <span class="mq-title">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 7h13l-3-3M3 12h9l-3-3M3 17h5l-3-3"/></svg>
        待发送队列
        <span class="mq-count">{{ list.length }}</span>
      </span>
      <span class="mq-meta">
        <button class="mq-clear" title="清空队列" @click.stop="clearAll">清空</button>
        <svg class="mq-chevron" :class="{ up: !collapsed }" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"/></svg>
      </span>
    </div>

    <div v-show="!collapsed" class="mq-body">
      <div v-for="(q, i) in list" :key="q.id" class="mq-item" :class="{ sending: q.status === 'sending' }">
        <div class="mq-index">{{ i + 1 }}</div>
        <textarea
          class="mq-text"
          :value="q.content"
          rows="1"
          placeholder="编辑后自动重新入队…"
          @input="onEdit(q.id, $event)"
        ></textarea>
        <div class="mq-actions">
          <button class="mq-act" title="上移" :disabled="i === 0" @click="move(q.id, -1)">↑</button>
          <button class="mq-act" title="下移" :disabled="i === list.length - 1" @click="move(q.id, 1)">↓</button>
          <button class="mq-act send" title="立即发送（空闲直接发 / 运行中插队队首）" @click="$emit('sendNow', q.id)">发送</button>
          <button class="mq-act del" title="删除" @click="remove(q.id)">✕</button>
        </div>
      </div>
      <div class="mq-hint">运行中发送的消息会进队列，当前任务完成后按此顺序自动补发；「发送」可指定某条优先。</div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from "vue";
import { useMessageQueueStore } from "../stores/messageQueue";

const props = defineProps<{ sessionId: string }>();
const emit = defineEmits<{ sendNow: [id: string] }>();

const queueStore = useMessageQueueStore();
const collapsed = ref(false);

const list = computed(() => queueStore.items(props.sessionId));

/** 就地编辑：直接写回 store（状态回到 queued，即「编辑后重新入队」） */
function onEdit(id: string, e: Event) {
  queueStore.edit(props.sessionId, id, (e.target as HTMLTextAreaElement).value);
}
function move(id: string, dir: -1 | 1) {
  queueStore.move(props.sessionId, id, dir);
}
function remove(id: string) {
  queueStore.remove(props.sessionId, id);
}
function clearAll() {
  queueStore.clear(props.sessionId);
}
</script>

<style scoped>
.mq-panel {
  width: 100%;
  max-width: 1100px;
  margin: 0 auto 8px;
  background: var(--bg-card);
  border: 1px solid var(--border);
  border-radius: 12px;
  overflow: hidden;
  box-shadow: 0 2px 10px rgba(0, 0, 0, 0.18);
}
.mq-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 8px 12px;
  cursor: pointer;
  user-select: none;
  background: rgba(166, 227, 161, 0.06);
  border-bottom: 1px solid var(--border);
}
.mq-head.collapsed { border-bottom: none; }
.mq-title {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 13px;
  font-weight: 600;
  color: var(--text-primary);
}
.mq-count {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 18px;
  height: 18px;
  padding: 0 5px;
  border-radius: 9px;
  background: var(--accent);
  color: #1e1e2e;
  font-size: 11px;
  font-weight: 700;
}
.mq-meta {
  display: flex;
  align-items: center;
  gap: 8px;
}
.mq-clear {
  border: none;
  background: transparent;
  color: var(--text-muted);
  font-size: 12px;
  cursor: pointer;
}
.mq-clear:hover { color: #f38ba8; }
.mq-chevron { color: var(--text-muted); transition: transform 0.2s; }
.mq-chevron.up { transform: rotate(180deg); }

.mq-body { padding: 8px 10px 10px; display: flex; flex-direction: column; gap: 8px; }
.mq-item {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 6px 8px;
  border: 1px solid var(--border);
  border-radius: 9px;
  background: rgba(205, 214, 244, 0.03);
}
.mq-item.sending { opacity: 0.6; }
.mq-index {
  flex-shrink: 0;
  width: 20px;
  height: 20px;
  border-radius: 50%;
  background: rgba(166, 227, 161, 0.16);
  color: var(--accent);
  font-size: 11px;
  font-weight: 700;
  display: flex;
  align-items: center;
  justify-content: center;
  margin-top: 2px;
}
.mq-text {
  flex: 1;
  min-width: 0;
  min-height: 34px;
  max-height: 140px;
  resize: vertical;
  background: transparent;
  border: none;
  outline: none;
  color: var(--text-primary);
  font-size: 13px;
  line-height: 1.5;
  font-family: var(--font-sans);
}
.mq-actions {
  display: flex;
  align-items: center;
  gap: 4px;
  flex-shrink: 0;
}
.mq-act {
  min-width: 26px;
  height: 26px;
  padding: 0 6px;
  border-radius: 6px;
  border: 1px solid var(--border);
  background: transparent;
  color: var(--text-secondary);
  font-size: 12px;
  cursor: pointer;
  transition: background 0.12s, color 0.12s;
}
.mq-act:hover:not(:disabled) { background: rgba(205, 214, 244, 0.08); color: var(--text-primary); }
.mq-act:disabled { opacity: 0.35; cursor: not-allowed; }
.mq-act.send { color: var(--accent); border-color: rgba(166, 227, 161, 0.4); }
.mq-act.send:hover { background: rgba(166, 227, 161, 0.16); }
.mq-act.del:hover { color: #f38ba8; border-color: rgba(243, 139, 168, 0.4); }

.mq-hint {
  font-size: 11px;
  color: var(--text-muted);
  line-height: 1.5;
  padding: 0 2px;
}
</style>
