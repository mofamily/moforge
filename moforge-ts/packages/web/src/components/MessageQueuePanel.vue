<template>
  <div class="mq-root">
    <div v-if="hasItems || policyOpen" class="mq-panel">
      <div class="mq-head" @click="collapsed = !collapsed">
        <span class="mq-title">
          待发消息
          <span class="mq-count">{{ list.length }}</span>
          <span v-if="failedCount" class="mq-failed-count">{{ failedCount }} 条失败</span>
          <span class="mq-srv" title="服务端队列策略（安全网队列，不影响你的输入）">服务端 · {{ serverPolicyLabel }}<template v-if="serverDepth > 0"> · 排队 {{ serverDepth }}</template></span>
        </span>
        <span class="mq-meta" @click.stop>
          <el-select
            class="mq-policy"
            :model-value="serverPolicy"
            size="small"
            placement="bottom-end"
            title="服务端队列策略（仅作用于服务端安全网队列；前端待发消息永不丢弃）"
            @update:model-value="onPolicyChange"
          >
            <el-option label="FIFO" value="serial" />
            <el-option label="满丢最早" value="drop_oldest" />
            <el-option label="按优先级" value="priority" />
            <el-option label="满则拒绝" value="reject" />
          </el-select>
          <button v-if="hasItems" class="mq-clear" title="清空待发消息（前端 + 服务端）" @click.stop="clearAll">清空</button>
          <button v-if="failedCount" class="mq-clear" title="清除所有失败项" @click.stop="clearFailed">清除失败</button>
          <button v-if="policyOpen && !hasItems" class="mq-clear" @click.stop="policyOpen = false">收起</button>
          <svg class="mq-chevron" :class="{ up: !collapsed }" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" @click.stop="collapsed = !collapsed"><polyline points="6 9 12 15 18 9"/></svg>
        </span>
      </div>

      <div v-show="!collapsed && hasItems" class="mq-body">
        <div v-for="(q, i) in list" :key="q.id" class="mq-item" :class="itemClass(q)">
          <div class="mq-index">{{ i + 1 }}</div>
          <el-input
            class="mq-text"
            type="textarea"
            :rows="1"
            :model-value="q.content"
            placeholder="编辑后自动重新入队…"
            @update:model-value="(v) => onEdit(q.id, v)"
          />
          <div v-if="isFailed(q)" class="mq-fail">发送失败：{{ failText(q) }} · 点「重试」重新发送，或删除该条</div>
          <div class="mq-actions">
            <button v-if="isFailed(q)" class="mq-act retry" title="清除失败标记并重新发送" @click="emitRetry(q.id)">重试</button>
            <button class="mq-act prio" :class="{ on: (q.priority ?? 0) > 0 }" title="标记/取消高优先级" @click="togglePrio(q.id)">⚑</button>
            <button class="mq-act" title="上移" :disabled="i === 0" @click="move(q.id, -1)">↑</button>
            <button class="mq-act" title="下移" :disabled="i === list.length - 1" @click="move(q.id, 1)">↓</button>
            <button class="mq-act send" title="立即发送" @click="emitSendNow(q.id)">发送</button>
            <button class="mq-act del" title="删除" @click="remove(q.id)">✕</button>
          </div>
        </div>
        <div class="mq-hint">运行中发送的消息会进队列，当前任务完成后按此顺序自动补发；失败消息会明确标出，不会被静默丢弃或卡住后续消息。点击标题栏可收起。</div>
      </div>

      <div v-show="!collapsed && !hasItems" class="mq-empty">
        当前没有待发消息。这里可预设<b>服务端队列策略</b>（仅作用于服务端安全网队列，你的输入永不丢弃）；当前策略：{{ serverPolicyLabel }}。
      </div>
    </div>
    <button v-else class="mq-entry" title="预设服务端队列策略" @click="policyOpen = true">发送策略</button>
  </div>
</template>
<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { useMessageQueueStore } from "../stores/messageQueue";

const props = defineProps<{ sessionId: string }>();
const emit = defineEmits<{ sendNow: [id: string]; retry: [id: string] }>();

const queueStore = useMessageQueueStore();
/** #219：队列为空时整体不渲染，只留「发送策略」入口，避免空队列面板常驻造成误解。 */
const policyOpen = ref(false);
/** #219：有排队消息时可收起（#219 复核修复：上一版把折叠能力整段删掉，消息多时会挡住对话区）。 */
const collapsed = ref(false);

const list = computed(() => queueStore.items(props.sessionId));
const hasItems = computed(() => list.value.length > 0);
const failedCount = computed(() => list.value.filter((q) => q.status === "failed").length);
watch(hasItems, (n) => { if (n) collapsed.value = false; });

const serverPolicy = computed(() => queueStore.queuePolicies[props.sessionId] || "serial");
const serverDepth = computed(() => queueStore.queueDepths[props.sessionId] || 0);
const serverPolicyLabel = computed(() => {
  switch (serverPolicy.value) {
    case "drop_oldest": return "满丢最早";
    case "priority": return "按优先级";
    case "reject": return "满则拒绝";
    default: return "FIFO";
  }
});

function emitRetry(id: string) { emit("retry", id); }
function emitSendNow(id: string) { emit("sendNow", id); }
function isFailed(q: { status: string }) { return q.status === "failed"; }
function itemClass(q: { status: string; priority?: number }) {
  return {
    failed: q.status === "failed",
    sending: q.status === "sending",
    prio: (q.priority ?? 0) > 0,
  };
}
function failText(q: { failReason?: string }) { return q.failReason || "未知原因"; }

function onPolicyChange(v: unknown) {
  if (v == null) return;
  queueStore.applyServerPolicy(props.sessionId, String(v));
}
function onEdit(id: string, value: unknown) {
  queueStore.edit(props.sessionId, id, String(value ?? ""));
}
function togglePrio(id: string) {
  const q = list.value.find((x) => x.id === id);
  const cur = q?.priority ?? 0;
  queueStore.setPriority(props.sessionId, id, cur > 0 ? 0 : 1);
}
function move(id: string, dir: -1 | 1) { queueStore.move(props.sessionId, id, dir); }
function remove(id: string) { queueStore.remove(props.sessionId, id); }
function clearFailed() { queueStore.clearFailed(props.sessionId); }
function clearAll() {
  queueStore.clear(props.sessionId);
  queueStore.clearServerQueue(props.sessionId);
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
.mq-srv {
  margin-left: 8px;
  font-size: 11px;
  font-weight: 500;
  color: var(--text-muted);
  white-space: nowrap;
}
.mq-policy {
  width: 96px;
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
/* #54：textarea → el-input(type=textarea)，容器弹性 + 覆盖内部样式 */
.mq-text {
  flex: 1;
  min-width: 0;
}
.mq-text :deep(.el-textarea__inner) {
  min-height: 34px;
  max-height: 140px;
  resize: vertical;
  background: transparent;
  box-shadow: none;
  color: var(--text-primary);
  font-size: 13px;
  line-height: 1.5;
  font-family: var(--font-sans);
  padding: 6px 8px;
}
.mq-text :deep(.el-textarea__inner:focus) {
  box-shadow: 0 0 0 1px var(--accent) inset;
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

.mq-panel.empty { box-shadow: none; }
.mq-empty {
  padding: 8px 12px 10px;
  font-size: 11px;
  color: var(--text-muted);
  line-height: 1.5;
}
.mq-empty b { color: var(--text-secondary); font-weight: 600; }
.mq-item.prio {
  border-color: rgba(249, 226, 175, 0.5);
  background: rgba(249, 226, 175, 0.06);
}
.mq-act.prio { color: var(--text-muted); }
.mq-act.prio.on {
  color: #f9e2af;
  border-color: rgba(249, 226, 175, 0.5);
  background: rgba(249, 226, 175, 0.14);
}
.mq-entry {
  display: inline-block; margin: 0 0 6px; padding: 2px 8px; font-size: 11px;
  border: 1px solid var(--border); border-radius: var(--radius);
  background: transparent; color: var(--text-muted); cursor: pointer;
}
.mq-entry:hover { border-color: var(--accent); color: var(--accent); }
.mq-item.failed { border-color: var(--danger, #f38ba8); }
.mq-fail { font-size: 11px; color: var(--danger, #f38ba8); line-height: 1.5; margin: 4px 0; }
.mq-act.retry { color: var(--danger, #f38ba8); }
.mq-failed-count { font-size: 10px; color: var(--danger, #f38ba8); margin-left: 4px; }
</style>
