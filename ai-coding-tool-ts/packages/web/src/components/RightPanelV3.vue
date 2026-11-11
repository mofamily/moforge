<template>
  <aside
    class="right-panel-v3"
    :style="{ width: collapsed ? '0px' : width + 'px', minWidth: collapsed ? '0' : '200px' }"
  >
    <div v-show="!collapsed" class="rp-inner">
      <!-- #206：轨迹入口统一由中栏标题行承担，右栏不再保留 tab，常驻任务拆分 + 变更记录 -->
      <div class="rp-task-wrap">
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

    </div>
  </aside>
</template>

<script setup lang="ts">
import { ref } from "vue";
import { List, Document } from "@element-plus/icons-vue";
import TaskPanel from "./TaskPanel.vue";
import ChangeRecord from "./ChangeRecord.vue";

/**
 * RightPanelV3 —— V3 右侧面板（任务拆分 + 变更记录）。
 * - #199 起轨迹由 ChatPanelV3 标题行按钮切到中栏全宽视图；
 * - #200 起用量移到对话区 header 的 chip + Popover；
 * - #206 起移除右栏重复的「Agent 轨迹」tab，此处常驻任务拆分 + 变更记录。
 * 通知中心已迁至 StatusBar 铃铛按钮（#通知迁移），本面板不再重复展示。
 */
const props = defineProps<{
  width: number;
  collapsed: boolean;
}>();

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

.rp-task-wrap {
  flex: 1;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  min-height: 0;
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
