<template>
  <aside
    class="right-panel-v3"
    :style="{ width: collapsed ? '0px' : width + 'px', minWidth: collapsed ? '0' : '200px' }"
  >
    <div v-show="!collapsed" class="rp-inner">
      <!-- 通知条：默认收起，有内容时显示角标并可展开 -->
      <div v-if="notifications.length" class="rp-notify-bar">
        <div class="rp-notify-summary" @click="notifyExpanded = !notifyExpanded">
          <el-icon><Bell /></el-icon>
          <span>{{ notifyExpanded ? "通知" : `通知 (${notifications.length})` }}</span>
          <el-icon class="rp-notify-arrow" :class="{ collapsed: !notifyExpanded }"><ArrowDown /></el-icon>
        </div>
        <div v-show="notifyExpanded" class="rp-notify-list">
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

      <!-- 标签栏：任务 / 轨迹 / 用量 -->
      <div class="rp-tabs">
        <button class="rp-tab" :class="{ active: activeTab === 'task' }" @click="activeTab = 'task'">
          <el-icon><List /></el-icon><span>任务</span>
        </button>
        <button class="rp-tab" :class="{ active: activeTab === 'trace' }" @click="activeTab = 'trace'">
          <el-icon><Connection /></el-icon><span>轨迹</span>
        </button>
        <button class="rp-tab" :class="{ active: activeTab === 'capability' }" @click="activeTab = 'capability'">
          <el-icon><Grid /></el-icon><span>能力</span>
        </button>
      </div>

      <!-- 任务拆分 + 变更记录（任务标签下，上下可拖动） -->
      <template v-if="activeTab === 'task'">
        <div class="rp-top" :style="{ height: topHeight + 'px' }">
          <div class="rp-pane-header">
            <el-icon><List /></el-icon>
            <span>任务拆分</span>
          </div>
          <div class="rp-pane-body">
            <TaskPanel />
          </div>
        </div>

        <!-- 水平拖动条 -->
        <div class="h-resize-handle" @mousedown="startHResize($event)"></div>

        <!-- 变更记录（下） -->
        <div class="rp-bottom" :style="{ flex: 1 }">
          <div class="rp-pane-header">
            <el-icon><Document /></el-icon>
            <span>变更记录</span>
          </div>
          <div class="rp-pane-body">
            <ChangeRecord />
          </div>
        </div>
      </template>

      <!-- 能力 B：Agent 循环轨迹（含底部用量，已取消独立「用量」标签页） -->
      <div v-else-if="activeTab === 'trace'" class="rp-tab-body">
        <TracePanel />
      </div>

      <!-- #34：Agent 能力清单（列出实际注册的工具，告诉用户 agent 有哪些功能） -->
      <div v-else class="rp-tab-body">
        <ToolCatalogPanel />
      </div>
    </div>
  </aside>
</template>

<script setup lang="ts">
import { ref, computed } from "vue";
import { Bell, ArrowDown, List, Document, Connection, Grid } from "@element-plus/icons-vue";
import TaskPanel from "./TaskPanel.vue";
import ChangeRecord from "./ChangeRecord.vue";
import TracePanel from "./TracePanel.vue";
import ToolCatalogPanel from "./ToolCatalogPanel.vue";
import { useChatStore } from "../stores/chat";
import { useAgent } from "../composables/useAgent";

/**
 * RightPanelV3 —— V3 右侧面板（任务 / 轨迹 / 用量 三标签）。
 * - 任务：任务拆分 + 变更记录（上下可拖动），保持历史行为；
 * - 轨迹：能力 B，Agent 循环轨迹回放（TracePanel）；
 * - 用量：能力 C，Token 用量统计（UsagePanel）。
 * 顶部紧凑通知条可在有工具调用/错误时展开查看。
 */
const props = defineProps<{
  width: number;
  collapsed: boolean;
}>();

const chatStore = useChatStore();
const agent = useAgent();

/** 右侧面板当前标签：task / trace / capability（用量已合并进轨迹区底部，不再单列标签页） */
const activeTab = ref<"task" | "trace" | "capability">("task");

const notifyExpanded = ref(false);
const topHeight = ref(loadTopHeight());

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

function loadTopHeight(): number {
  const saved = localStorage.getItem("v3-right-top-height");
  return saved ? parseInt(saved, 10) : 240;
}

function saveTopHeight() {
  localStorage.setItem("v3-right-top-height", String(topHeight.value));
}

function startHResize(e: MouseEvent) {
  const panel = document.querySelector(".right-panel-v3 .rp-inner") as HTMLElement | null;
  if (!panel) return;
  const notifyBar = panel.querySelector(".rp-notify-bar") as HTMLElement | null;
  const available = panel.clientHeight - (notifyBar?.clientHeight || 0) - 8;
  const minTop = 120;
  const maxTop = Math.max(minTop, available - 120);

  let startY = e.clientY;
  let startHeight = topHeight.value;

  function onMove(ev: MouseEvent) {
    const delta = ev.clientY - startY;
    let h = startHeight + delta;
    h = Math.max(minTop, Math.min(maxTop, h));
    topHeight.value = h;
  }

  function onUp() {
    document.removeEventListener("mousemove", onMove);
    document.removeEventListener("mouseup", onUp);
    document.body.style.cursor = "";
    document.body.style.userSelect = "";
    saveTopHeight();
  }

  document.addEventListener("mousemove", onMove);
  document.addEventListener("mouseup", onUp);
  document.body.style.cursor = "row-resize";
  document.body.style.userSelect = "none";
  e.preventDefault();
}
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
  overflow-x: hidden;
  width: 100%;
  /* 面板变窄时允许内部内容收缩而非被 overflow:hidden 裁掉右侧文字 */
  min-width: 0;
}

.rp-notify-bar {
  flex-shrink: 0;
  border-bottom: 1px solid var(--border);
  background: var(--bg-primary);
}
.rp-notify-summary {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 12px;
  font-size: 12px;
  color: var(--text-secondary);
  cursor: pointer;
  transition: background 0.15s;
}
.rp-notify-summary:hover {
  background: var(--bg-input);
}
.rp-notify-arrow {
  margin-left: auto;
  transition: transform 0.2s;
}
.rp-notify-arrow.collapsed {
  transform: rotate(-90deg);
}
.rp-notify-list {
  padding: 0 12px 10px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.rp-notify-item {
  display: flex;
  gap: 8px;
  padding: 8px 10px;
  border: 1px solid var(--border);
  border-radius: 6px;
  background: var(--bg-secondary);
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
  font-size: 12px;
  color: var(--text-primary);
  font-weight: 500;
}
.rp-notify-desc {
  font-size: 11px;
  color: var(--text-muted);
  margin-top: 2px;
}

.rp-top,
.rp-bottom {
  display: flex;
  flex-direction: column;
  overflow: hidden;
  min-height: 120px;
}
.rp-pane-header {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 12px;
  font-size: 12px;
  font-weight: 600;
  color: var(--text-muted);
  border-bottom: 1px solid var(--border);
  flex-shrink: 0;
  text-transform: uppercase;
  letter-spacing: 0.5px;
}
.rp-pane-body {
  flex: 1;
  overflow: hidden;
  position: relative;
}
.rp-pane-body > * {
  height: 100%;
}

.rp-tabs {
  display: flex;
  flex-shrink: 0;
  border-bottom: 1px solid var(--border);
  background: var(--bg-tertiary);
}
.rp-tab {
  flex: 1;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  padding: 8px 4px;
  font-size: 12px;
  color: var(--text-muted);
  background: transparent;
  border: none;
  border-bottom: 2px solid transparent;
  cursor: pointer;
  transition: color 0.15s, border-color 0.15s;
}
.rp-tab:hover {
  color: var(--text-secondary);
}
.rp-tab.active {
  color: var(--text-primary);
  border-bottom-color: var(--accent);
  font-weight: 600;
}
.rp-tab-body {
  flex: 1;
  overflow: hidden;
  display: flex;
  min-height: 0;
}
.rp-tab-body > * {
  flex: 1;
}

.h-resize-handle {
  height: 4px;
  cursor: row-resize;
  background: transparent;
  flex-shrink: 0;
  transition: background 0.15s;
  z-index: 10;
}
.h-resize-handle:hover {
  background: var(--accent);
  opacity: 0.6;
}
</style>
