<template>
  <aside
    class="right-panel-v3"
    :style="{ width: collapsed ? '0px' : width + 'px', minWidth: collapsed ? '0' : '200px' }"
  >
    <div v-show="!collapsed" class="rp-inner">
      <el-tabs v-model="activeTab" class="rp-tabs">
        <el-tab-pane label="任务拆分" name="task" />
        <el-tab-pane label="变更记录" name="changes" />
        <el-tab-pane label="通知" name="notify" />
      </el-tabs>

      <div class="rp-content">
        <div v-show="activeTab === 'task'" class="rp-pane">
          <TaskPanel />
        </div>
        <div v-show="activeTab === 'changes'" class="rp-pane">
          <ChangeRecord />
        </div>
        <div v-show="activeTab === 'notify'" class="rp-pane rp-notify">
          <div v-if="!notifications.length" class="rp-empty">暂无通知</div>
          <div
            v-for="n in notifications"
            :key="n.id"
            class="rp-notify-item"
            :class="`lvl-${n.level}`"
          >
            <span class="rp-notify-dot" />
            <div class="rp-notify-body">
              <div class="rp-notify-title">{{ n.title }}</div>
              <div class="rp-notify-desc">{{ n.desc }}</div>
            </div>
          </div>
        </div>
      </div>
    </div>
  </aside>
</template>

<script setup lang="ts">
import { ref, computed } from "vue";
import TaskPanel from "./TaskPanel.vue";
import ChangeRecord from "./ChangeRecord.vue";
import { useChatStore } from "../stores/chat";
import { useAgent } from "../composables/useAgent";

/**
 * RightPanelV3 —— V3 右侧面板（结合 V2 任务/变更，新增通知页）。
 * 以 Tab 在「任务拆分（TaskPanel）/ 变更记录（ChangeRecord）/ 通知」间切换。
 * 通知页汇总当前进行中的工具调用与全局错误，便于即时掌握 Agent 状态。
 *
 * props：width / collapsed。
 */
const props = defineProps<{
  width: number;
  collapsed: boolean;
}>();

const chatStore = useChatStore();
const agent = useAgent();
const activeTab = ref<"task" | "changes" | "notify">("task");

const notifications = computed(() => {
  const list: { id: string; level: "info" | "warn" | "error"; title: string; desc: string }[] = [];
  for (const t of chatStore.activeToolCalls) {
    list.push({
      id: `tc-${t.id}`,
      level: t.status === "error" ? "error" : t.status === "awaiting_approval" ? "warn" : "info",
      title: `工具: ${t.name}`,
      desc: `状态: ${t.status}`,
    });
  }
  if (agent.error.value) {
    list.push({ id: "err", level: "error", title: "执行错误", desc: agent.error.value });
  }
  return list;
});
</script>

<style scoped>
.right-panel-v3 {
  display: flex;
  flex-direction: column;
  border-left: 1px solid var(--border);
  background: var(--bg-secondary);
  overflow: hidden;
  transition: width 0.05s;
  flex-shrink: 0;
}
.rp-inner {
  display: flex;
  flex-direction: column;
  height: 100%;
  overflow: hidden;
  width: 100%;
}
.rp-tabs {
  flex-shrink: 0;
  padding: 0 8px;
}
.rp-tabs :deep(.el-tabs__header) {
  margin: 0;
}
.rp-tabs :deep(.el-tabs__nav-wrap::after) {
  background: var(--border);
}
.rp-content {
  flex: 1;
  overflow: hidden;
  min-height: 0;
  display: flex;
}
.rp-pane {
  flex: 1;
  overflow: auto;
  min-height: 0;
}
.rp-notify {
  padding: 10px 12px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.rp-empty {
  font-size: 12px;
  color: var(--text-muted);
  text-align: center;
  padding: 24px 0;
}
.rp-notify-item {
  display: flex;
  gap: 8px;
  padding: 8px 10px;
  border: 1px solid var(--border);
  border-radius: 6px;
  background: var(--bg-primary);
}
.rp-notify-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  margin-top: 4px;
  flex-shrink: 0;
  background: var(--accent);
}
.rp-notify-item.lvl-warn .rp-notify-dot { background: var(--warning); }
.rp-notify-item.lvl-error .rp-notify-dot { background: var(--danger); }
.rp-notify-title {
  font-size: 13px;
  color: var(--text-primary);
  font-weight: 500;
}
.rp-notify-desc {
  font-size: 11px;
  color: var(--text-muted);
  margin-top: 2px;
}
</style>
