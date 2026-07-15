<template>
  <aside class="right-panel-v2" :style="{ width: collapsed ? '0px' : width + 'px', minWidth: collapsed ? '0' : '200px' }">
    <div v-show="!collapsed" class="right-panel-inner">
      <div class="rp-header">
        <div class="rp-workspace-info">
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
            <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/>
          </svg>
          <span class="rp-ws-name">{{ projectStore.projectName || "工作目录" }}</span>
        </div>
        <div class="rp-path">{{ projectStore.rootPath || "未设置" }}</div>
      </div>

      <div class="rp-split-area">
        <div class="rp-top-section" :style="{ flex: '1 1 0' }">
          <div class="section-label">任务拆分</div>
          <div class="rp-top-body">
            <TaskPanel />
          </div>
        </div>

        <div
          class="rp-split-handle"
          :class="{ dragging: isDragging }"
          @mousedown="startVerticalResize"
        />

        <div class="rp-bottom-section" :style="{ flex: `0 0 ${bottomHeight}px` }">
          <ChangeRecord />
        </div>
      </div>
    </div>
  </aside>
</template>

<script setup lang="ts">
import { ref } from "vue";
import TaskPanel from "./TaskPanel.vue";
import ChangeRecord from "./ChangeRecord.vue";
import { useProjectStore } from "../stores/project";

/**
 * RightPanelV2 —— V2 版右侧面板。
 * 职责：顶部工作目录信息；中部可上下拖拽分栏，上为「任务拆分」（TaskPanel，当前计划步骤树），
 * 下为「变更记录」（ChangeRecord，可展开查看 git diff / log）。支持折叠与自定义宽度。
 *
 * 关键 props：width（面板宽度）、collapsed（是否折叠）。
 */
defineProps<{
  width: number;
  collapsed: boolean;
}>();

const projectStore = useProjectStore();
const bottomHeight = ref(220);
const isDragging = ref(false);

/** 拖拽分栏手柄：实时调整下方面板（变更记录）高度，并在区间内钳制。 */
function startVerticalResize(e: MouseEvent) {
  e.preventDefault();
  isDragging.value = true;

  const startY = e.clientY;
  const startH = bottomHeight.value;
  const container = (e.currentTarget as HTMLElement).parentElement as HTMLElement;

  function onMove(me: MouseEvent) {
    const delta = startY - me.clientY;
    const minH = 120;
    const maxH = (container?.clientHeight || 600) - 160;
    bottomHeight.value = Math.max(minH, Math.min(maxH, startH + delta));
  }

  function onUp() {
    isDragging.value = false;
    document.removeEventListener("mousemove", onMove);
    document.removeEventListener("mouseup", onUp);
  }

  document.addEventListener("mousemove", onMove);
  document.addEventListener("mouseup", onUp);
}
</script>

<style scoped>
.right-panel-v2 {
  display: flex;
  flex-direction: column;
  border-left: 1px solid var(--border);
  background: var(--bg-secondary);
  overflow: hidden;
  transition: width 0.05s;
  flex-shrink: 0;
}

.right-panel-inner {
  display: flex;
  flex-direction: column;
  height: 100%;
  overflow: hidden;
  width: 100%;
}

.rp-header {
  padding: 10px 12px;
  border-bottom: 1px solid var(--border);
  flex-shrink: 0;
}

.rp-workspace-info {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-bottom: 2px;
}

.rp-ws-name {
  font-size: 13px;
  font-weight: 600;
  color: var(--text-primary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.rp-path {
  font-size: 11px;
  color: var(--text-muted);
  font-family: "JetBrains Mono", monospace;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.rp-split-area {
  flex: 1;
  overflow: hidden;
  display: flex;
  flex-direction: column;
  min-height: 0;
}

.rp-top-section {
  overflow: hidden;
  min-height: 0;
  display: flex;
  flex-direction: column;
}

.rp-top-body {
  flex: 1;
  overflow: auto;
  min-height: 0;
}

.rp-split-handle {
  height: 4px;
  cursor: row-resize;
  flex-shrink: 0;
  background: var(--border);
  transition: background 0.15s;
  margin: 2px 0;
}

.rp-split-handle:hover,
.rp-split-handle.dragging {
  background: var(--accent);
}

.rp-bottom-section {
  min-height: 100px;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

.section-label {
  padding: 6px 12px 4px;
  font-size: 11px;
  font-weight: 600;
  color: var(--text-muted);
  text-transform: uppercase;
  letter-spacing: 0.5px;
  user-select: none;
  flex-shrink: 0;
}
</style>
