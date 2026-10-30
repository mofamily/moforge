<template>
  <div v-show="shouldShow" class="mq-panel" :class="{ collapsed: collapsed, empty: !hasItems }">
    <div class="mq-head" @click="collapsed = !collapsed">
      <span class="mq-title">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 7h13l-3-3M3 12h9l-3-3M3 17h5l-3-3"/></svg>
        待发送队列
        <span class="mq-count">{{ list.length }}</span>
        <span class="mq-srv" title="服务端队列策略（§3.1，仅作用于服务端安全网队列，不影响本前端待发送缓冲）">服务端 · {{ serverPolicyLabel }}<template v-if="serverDepth > 0"> · 排队 {{ serverDepth }}</template></span>
      </span>
      <span class="mq-meta">
        <!-- #52：原生 select 弹出列表是浏览器默认样式，与整体 UI 割裂 → 换 element-plus el-select -->
        <el-select
          class="mq-policy"
          :model-value="serverPolicy"
          size="small"
          placement="bottom-end"
          title="服务端队列策略（仅作用于服务端安全网队列；前端待发送队列永不丢弃，故『满丢最早/满则拒绝』只影响服务端，不影响你的输入）"
          @update:model-value="onPolicyChange"
        >
          <el-option label="FIFO" value="serial" />
          <el-option label="满丢最早" value="drop_oldest" />
          <el-option label="按优先级" value="priority" />
          <el-option label="满则拒绝" value="reject" />
        </el-select>
        <button class="mq-clear" title="清空队列（前端 + 服务端）" @click.stop="clearAll">清空</button>
        <svg class="mq-chevron" :class="{ up: !collapsed }" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"/></svg>
      </span>
    </div>

    <div v-show="!collapsed && list.length" class="mq-body">
      <div v-for="(q, i) in list" :key="q.id" class="mq-item" :class="{ sending: q.status === 'sending', prio: (q.priority ?? 0) > 0 }">
        <div class="mq-index">{{ i + 1 }}</div>
        <!-- #54：原生 textarea → element-plus el-input（textarea 形态） -->
        <el-input
          class="mq-text"
          type="textarea"
          :rows="1"
          :model-value="q.content"
          placeholder="编辑后自动重新入队…"
          @update:model-value="(v) => onEdit(q.id, String(v ?? ''))"
        />
        <div class="mq-actions">
          <button class="mq-act prio" :class="{ on: (q.priority ?? 0) > 0 }" title="标记/取消高优先级（仅影响发送顺序，不丢弃消息）" @click="togglePrio(q.id)">⚑</button>
          <button class="mq-act" title="上移" :disabled="i === 0" @click="move(q.id, -1)">↑</button>
          <button class="mq-act" title="下移" :disabled="i === list.length - 1" @click="move(q.id, 1)">↓</button>
          <button class="mq-act send" title="立即发送（空闲直接发 / 运行中插队队首）" @click="$emit('sendNow', q.id)">发送</button>
          <button class="mq-act del" title="删除" @click="remove(q.id)">✕</button>
        </div>
      </div>
      <div class="mq-hint">运行中发送的消息会进队列，当前任务完成后按此顺序自动补发；「发送」可指定某条优先。标记 ⚑ 高优先级的消息会排到最前（非破坏性，绝不丢弃）。</div>
    </div>

    <div v-show="!collapsed && list.length === 0" class="mq-empty">
      前端待发送队列为空。可在此预设<b>服务端队列策略</b>（仅作用于服务端安全网队列，你的输入永不丢弃）；当前策略：{{ serverPolicyLabel }}。
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { useMessageQueueStore } from "../stores/messageQueue";

const props = defineProps<{ sessionId: string }>();
const emit = defineEmits<{ sendNow: [id: string] }>();

const queueStore = useMessageQueueStore();
const collapsed = ref(true);

const list = computed(() => queueStore.items(props.sessionId));
/** 按需展示：队列为空且未手动展开时整体隐藏；有排队消息时自动展开（用户反馈：不该一直展示空面板） */
const hasItems = computed(() => list.value.length > 0);
const shouldShow = computed(() => hasItems.value || !collapsed.value);
watch(hasItems, (n) => { if (n) collapsed.value = false; });

/** §3.1：当前会话生效的服务端队列策略（由 task-state 初始化 / queue_state 实时更新） */
const serverPolicy = computed(() => queueStore.queuePolicies[props.sessionId] || "serial");
/** §3.1：服务端排队深度（正常流程前端预缓冲故多为 0，仅作安全网可见性） */
const serverDepth = computed(() => queueStore.queueDepths[props.sessionId] || 0);
/** 策略值 → 简短中文标签 */
const serverPolicyLabel = computed(() => {
  switch (serverPolicy.value) {
    case "drop_oldest": return "满丢最早";
    case "priority": return "按优先级";
    case "reject": return "满则拒绝";
    default: return "FIFO";
  }
});
/** 切换服务端队列策略（el-select 值类型宽松，统一归一为字符串） */
function onPolicyChange(v: unknown) {
  if (v == null) return;
  queueStore.applyServerPolicy(props.sessionId, String(v));
}

/** 就地编辑：直接写回 store（状态回到 queued，即「编辑后重新入队」）；#54 el-input 直传字符串 */
function onEdit(id: string, value: string) {
  queueStore.edit(props.sessionId, id, value);
}
/** §3.1：切换某条消息的前端高优先级（非破坏性，仅改变出队顺序；0/1 二值） */
function togglePrio(id: string) {
  const q = list.value.find((x) => x.id === id);
  const cur = q?.priority ?? 0;
  queueStore.setPriority(props.sessionId, id, cur > 0 ? 0 : 1);
}
function move(id: string, dir: -1 | 1) {
  queueStore.move(props.sessionId, id, dir);
}
function remove(id: string) {
  queueStore.remove(props.sessionId, id);
}
function clearAll() {
  // 同时清空前端待发送队列与服务端安全网队列（不中断在途任务）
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
</style>
