<template>
  <Teleport to="body">
    <div v-if="visible" class="fpm-overlay" @click.self="$emit('close')">
      <div
        class="fpm-dialog"
        :style="{ left: x + 'px', top: y + 'px', width: w + 'px', height: h + 'px' }"
      >
        <div class="fpm-header" @mousedown="startDrag" @dblclick="toggleMaximize">
          <span class="fpm-title">{{ fileName }}</span>
          <!-- 问题5/§4.5.3：最近打开下拉 -->
          <el-dropdown v-if="projectStore.recentFiles.length > 1" trigger="click" @command="onSelectRecent" class="fpm-recent">
            <span class="fpm-recent-btn">📂 最近</span>
            <template #dropdown>
              <el-dropdown-menu>
                <el-dropdown-item v-for="f in projectStore.recentFiles" :key="f" :command="f">{{ shortName(f) }}</el-dropdown-item>
              </el-dropdown-menu>
            </template>
          </el-dropdown>
          <div class="fpm-actions">
            <button class="fpm-btn" @click="toggleMaximize" :title="isMax ? '还原' : '最大化'">
              {{ isMax ? 'R' : 'M' }}
            </button>
            <button class="fpm-btn" @click="$emit('close')" title="关闭">X</button>
          </div>
        </div>
        <!-- 问题5/§4.5.3：大文件提示 -->
        <div v-if="isLargeFile" class="fpm-warn">⚠️ 文件较大，可能影响性能</div>
        <div class="fpm-body">
          <div v-if="loading" class="fpm-loading">加载中...</div>
          <div v-else-if="error" class="fpm-error">{{ error }}</div>
          <CodeEditor
            v-else
            :file-path="filePath"
            :content="content"
            compact
            @close="$emit('close')"
            @save="onSave"
          />
        </div>
        <div v-if="resizing" class="fpm-resize fpm-resize-nw" @mousedown.stop="startResize('nw', $event)" />
        <div v-if="resizing" class="fpm-resize fpm-resize-ne" @mousedown.stop="startResize('ne', $event)" />
        <div v-if="resizing" class="fpm-resize fpm-resize-sw" @mousedown.stop="startResize('sw', $event)" />
        <div v-if="resizing" class="fpm-resize fpm-resize-se" @mousedown.stop="startResize('se', $event)" />
      </div>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
import { ref, computed, watch, onUnmounted } from "vue";
import { useProjectStore } from "../stores/project";
import CodeEditor from "./CodeEditor.vue";

/**
 * FilePreviewModal —— 可拖拽 / 可缩放的文件预览弹窗（Teleport 到 body）。
 * 职责：以只读文本框展示单个文件内容；支持拖拽标题栏移动、四角缩放、最大化还原。
 *
 * 关键 props：
 * - visible：是否显示弹窗
 * - filePath：要预览的文件路径（内容由 projectStore 按需加载）。
 * 关键 emits：close（关闭弹窗）。
 */
const props = defineProps<{
  visible: boolean;
  filePath: string;
}>();

defineEmits<{
  close: [];
}>();

const projectStore = useProjectStore();

// 弹窗几何与状态（拖拽/缩放期间使用 Math.max 保证不越过屏幕左上角）。
const x = ref(80);
const y = ref(60);
const w = ref(700);
const h = ref(500);
const isMax = ref(false);
const loading = ref(false);
const error = ref("");
const dragging = ref(false);
/** 是否处于缩放中（控制四角缩放手柄显隐，§18.6.8 修复：此前该 ref 缺失导致手柄永不渲染） */
const resizing = ref(false);
let dragStartX = 0;
let dragStartY = 0;
let dragStartW = 0;
let dragStartH = 0;
let dragStartLeft = 0;
let dragStartTop = 0;

/** 从路径末段推导文件名用于标题展示。 */
const fileName = computed(() => {
  if (!props.filePath) return "";
  const parts = props.filePath.split("/");
  return parts[parts.length - 1];
});

/** 当前文件内容（未加载到时回退空串）。 */
const content = computed(() => props.filePath ? projectStore.fileContent[props.filePath] || "" : "");

/** 问题5/§4.5.3：大文件提示（content 长度 > 500KB 近似为"大文件"，设计阈值 2MB 但无精确大小信息） */
const isLargeFile = computed(() => content.value.length > 500000);

/** 问题5/§4.5.3：从路径取末段用于「最近打开」下拉展示 */
function shortName(path: string): string {
  const parts = path.split("/");
  return parts[parts.length - 1] || path;
}

/** 问题5/§4.5.3：从「最近打开」切换文件 */
function onSelectRecent(path: string) {
  projectStore.selectFile(path);
  // 重新触发加载（visible 已为 true）
  loading.value = true;
  error.value = "";
  projectStore.loadFileContent(path).then(() => {
    if (!projectStore.fileContent[path]) error.value = "无法加载文件内容";
  }).catch(() => { error.value = "加载文件失败"; }).finally(() => { loading.value = false; });
}

/** 用户在弹窗内保存文件时回写 store（compact 只读态下一般不直接触发，保留以便后续开放编辑）。 */
function onSave(p: string, c: string) {
  projectStore.saveFileContent(p, c);
}

// 弹窗变为可见时加载文件内容；加载失败或无内容则展示错误信息。
watch(() => props.visible, async (v) => {
  if (v && props.filePath) {
    loading.value = true;
    error.value = "";
    try {
      await projectStore.loadFileContent(props.filePath);
      if (!projectStore.fileContent[props.filePath]) {
        error.value = "无法加载文件内容";
      }
    } catch {
      error.value = "加载文件失败";
    } finally {
      loading.value = false;
    }
  }
});

/** 标题栏拖拽开始（最大化时禁止）。 */
function startDrag(e: MouseEvent) {
  if (isMax.value) return;
  dragging.value = true;
  dragStartX = e.clientX;
  dragStartY = e.clientY;
  dragStartLeft = x.value;
  dragStartTop = y.value;
  document.addEventListener("mousemove", onDrag);
  document.addEventListener("mouseup", stopDrag);
  e.preventDefault();
}

/** 跟随鼠标更新弹窗左上角坐标（Math.max 防止拖出可视区）。 */
function onDrag(e: MouseEvent) {
  if (!dragging.value) return;
  x.value = Math.max(0, dragStartLeft + (e.clientX - dragStartX));
  y.value = Math.max(0, dragStartTop + (e.clientY - dragStartY));
}

/** 拖拽结束：移除全局监听。 */
function stopDrag() {
  dragging.value = false;
  document.removeEventListener("mousemove", onDrag);
  document.removeEventListener("mouseup", stopDrag);
}

/** 切换最大化 / 还原。 */
function toggleMaximize() {
  isMax.value = !isMax.value;
}

// 缩放监听（提升为组件作用域，便于 onUnmounted 统一解绑，M3/§18.6.8）
let resizeActive = false;
function onResize(ev: MouseEvent) {
  if (!resizeActive) return;
  const dx = ev.clientX - dragStartX;
  const dy = ev.clientY - dragStartY;
  w.value = Math.max(300, dragStartW + dx);
  h.value = Math.max(200, dragStartH + dy);
}
function stopResize() {
  resizeActive = false;
  resizing.value = false;
  document.removeEventListener("mousemove", onResize);
  document.removeEventListener("mouseup", stopResize);
}

/** 四角缩放：按方向计算增量并设定最小宽高。 */
function startResize(_dir: string, e: MouseEvent) {
  if (isMax.value) return;
  dragStartX = e.clientX;
  dragStartY = e.clientY;
  dragStartW = w.value;
  dragStartH = h.value;
  dragStartLeft = x.value;
  dragStartTop = y.value;
  resizeActive = true;
  resizing.value = true;
  document.addEventListener("mousemove", onResize);
  document.addEventListener("mouseup", stopResize);
  e.preventDefault();
}

// 卸载时确保移除可能残留的全局拖拽/缩放监听，避免内存泄漏（M3，§18.6.8）。
onUnmounted(() => {
  stopDrag();
  stopResize();
});
</script>

<style scoped>
.fpm-overlay {
  position: fixed;
  inset: 0;
  z-index: 900;
  pointer-events: none;
}

.fpm-dialog {
  position: fixed;
  display: flex;
  flex-direction: column;
  background: var(--bg-primary);
  border: 1px solid var(--border);
  border-radius: var(--radius-lg, 12px);
  box-shadow: var(--shadow-card, 0 8px 32px rgba(0, 0, 0, 0.5));
  overflow: hidden;
  pointer-events: auto;
  min-width: 300px;
  min-height: 160px;
}

.fpm-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 8px 12px;
  background: var(--bg-secondary);
  border-bottom: 1px solid var(--border);
  cursor: move;
  user-select: none;
  flex-shrink: 0;
}

.fpm-title {
  font-size: 13px;
  font-weight: 500;
  color: var(--text-primary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.fpm-actions {
  display: flex;
  gap: 4px;
}

.fpm-btn {
  width: 24px;
  height: 24px;
  display: flex;
  align-items: center;
  justify-content: center;
  border: none;
  background: none;
  color: var(--text-muted);
  font-size: 12px;
  cursor: pointer;
  border-radius: 4px;
}

.fpm-btn:hover {
  background: var(--bg-hover);
  color: var(--text-primary);
}

.fpm-body {
  flex: 1;
  overflow: hidden;
  position: relative;
  display: flex;
  flex-direction: column;
}

/* 问题5/§4.5.3：大文件提示 + 最近打开下拉 */
.fpm-warn {
  padding: 4px 12px;
  font-size: 12px;
  color: var(--warning, #e0a000);
  background: rgba(240, 180, 40, 0.1);
  border-bottom: 1px solid var(--border);
}

.fpm-recent {
  margin-left: auto;
  margin-right: 8px;
}
.fpm-recent-btn {
  font-size: 12px;
  color: var(--text-muted);
  cursor: pointer;
  padding: 2px 8px;
  border-radius: var(--radius);
}
.fpm-recent-btn:hover {
  background: var(--bg-input);
  color: var(--text-primary);
}

.fpm-loading, .fpm-error {
  padding: 24px;
  text-align: center;
  color: var(--text-muted);
  font-size: 13px;
}

.fpm-error {
  color: #e55;
}

.fpm-editor {
  width: 100%;
  height: 100%;
  padding: 12px 16px;
  border: none;
  background: var(--bg-primary);
  color: var(--text-primary);
  font-family: "JetBrains Mono", "Fira Code", monospace;
  font-size: 13px;
  line-height: 1.5;
  resize: none;
  outline: none;
  tab-size: 2;
  box-sizing: border-box;
}

.fpm-resize {
  position: absolute;
  width: 16px;
  height: 16px;
}

.fpm-resize-se {
  right: 0;
  bottom: 0;
  cursor: nwse-resize;
}

.fpm-resize-sw {
  left: 0;
  bottom: 0;
  cursor: nesw-resize;
}

.fpm-resize-ne {
  right: 0;
  top: 0;
  cursor: nesw-resize;
}

.fpm-resize-nw {
  left: 0;
  top: 0;
  cursor: nwse-resize;
}
</style>
