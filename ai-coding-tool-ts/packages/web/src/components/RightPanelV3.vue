<template>
  <aside
    class="right-panel-v3"
    :style="{ width: collapsed ? '0px' : width + 'px', minWidth: collapsed ? '0' : '200px' }"
  >
    <div v-show="!collapsed" class="rp-inner">
      <!-- 标签栏：任务 / 轨迹（#61：「能力」已迁至 设置 → Agent → 能力，此处不再重复） -->
      <div class="rp-tabs">
        <button class="rp-tab" :class="{ active: activeTab === 'task' }" @click="activeTab = 'task'">
          <el-icon><List /></el-icon><span>任务</span>
        </button>
        <button class="rp-tab" :class="{ active: activeTab === 'trace' }" @click="activeTab = 'trace'" title="Agent 内部调用链：上下文 / 请求 / 响应 / 工具">
          <el-icon><Connection /></el-icon><span>Agent 轨迹</span>
        </button>
      </div>

      <!-- 任务拆分 + 变更记录（任务标签下，上下可拖动） -->
      <div v-show="activeTab === 'task'" class="rp-task-wrap">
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
      </div>

      <!-- 能力 B：Agent 循环轨迹（含底部用量，已取消独立「用量」标签页） -->
      <div v-show="activeTab === 'trace'" class="rp-tab-body">
        <TracePanel />
      </div>
    </div>
  </aside>
</template>

<script setup lang="ts">
import { ref } from "vue";
import { List, Document, Connection } from "@element-plus/icons-vue";
import TaskPanel from "./TaskPanel.vue";
import ChangeRecord from "./ChangeRecord.vue";
import TracePanel from "./TracePanel.vue";

/**
 * RightPanelV3 —— V3 右侧面板（任务 / 轨迹 / 用量 三标签）。
 * - 任务：任务拆分 + 变更记录（上下可拖动），保持历史行为；
 * - 轨迹：能力 B，Agent 循环轨迹回放（TracePanel）；
 * - 用量：能力 C，Token 用量统计（UsagePanel）。
 * 通知中心已迁至 StatusBar 铃铛按钮（#通知迁移），本面板不再重复展示。
 */
const props = defineProps<{
  width: number;
  collapsed: boolean;
}>();

/** 右侧面板当前标签：task / trace（#61：capability 已迁至设置页） */
const activeTab = ref<"task" | "trace">("task");

const topHeight = ref(loadTopHeight());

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
  const available = panel.clientHeight - 8;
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
/* #162 C：任务页与轨迹页改为 v-show 保活——旧 v-if/v-else 会在切页时卸载 TracePanel，
   导致「切到任务页再回来」时轨迹重新 load 且展开态丢失，表现为「执行中轨迹不见了」。 */
.rp-task-wrap {
  flex: 1;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  min-height: 0;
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
