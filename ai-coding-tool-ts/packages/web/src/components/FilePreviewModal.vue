<template>
  <Teleport to="body">
    <div v-if="visible" class="fpm-overlay" @click.self="$emit('close')">
      <div
        class="fpm-dialog"
        :style="{ left: x + 'px', top: y + 'px', width: w + 'px', height: h + 'px' }"
      >
        <div class="fpm-header" @mousedown="startDrag" @dblclick="toggleMaximize">
          <span class="fpm-title">{{ fileName }}</span>
          <div class="fpm-actions">
            <button class="fpm-btn" @click="toggleMaximize" :title="isMax ? '还原' : '最大化'">
              {{ isMax ? 'R' : 'M' }}
            </button>
            <button class="fpm-btn" @click="$emit('close')" title="关闭">X</button>
          </div>
        </div>
        <div class="fpm-body">
          <div v-if="loading" class="fpm-loading">加载中...</div>
          <div v-else-if="error" class="fpm-error">{{ error }}</div>
          <textarea
            v-else
            class="fpm-editor"
            :value="content"
            readonly
            spellcheck="false"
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

const props = defineProps<{
  visible: boolean;
  filePath: string;
}>();

defineEmits<{
  close: [];
}>();

const projectStore = useProjectStore();

const x = ref(80);
const y = ref(60);
const w = ref(700);
const h = ref(500);
const isMax = ref(false);
const loading = ref(false);
const error = ref("");
const dragging = ref(false);
let dragStartX = 0;
let dragStartY = 0;
let dragStartW = 0;
let dragStartH = 0;
let dragStartLeft = 0;
let dragStartTop = 0;

const fileName = computed(() => {
  if (!props.filePath) return "";
  const parts = props.filePath.split("/");
  return parts[parts.length - 1];
});

const content = computed(() => props.filePath ? projectStore.fileContent[props.filePath] || "" : "");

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

function onDrag(e: MouseEvent) {
  if (!dragging.value) return;
  x.value = Math.max(0, dragStartLeft + (e.clientX - dragStartX));
  y.value = Math.max(0, dragStartTop + (e.clientY - dragStartY));
}

function stopDrag() {
  dragging.value = false;
  document.removeEventListener("mousemove", onDrag);
  document.removeEventListener("mouseup", stopDrag);
}

function toggleMaximize() {
  isMax.value = !isMax.value;
}

function startResize(_dir: string, e: MouseEvent) {
  if (isMax.value) return;
  dragStartX = e.clientX;
  dragStartY = e.clientY;
  dragStartW = w.value;
  dragStartH = h.value;
  dragStartLeft = x.value;
  dragStartTop = y.value;

  const onResize = (ev: MouseEvent) => {
    const dx = ev.clientX - dragStartX;
    const dy = ev.clientY - dragStartY;
    w.value = Math.max(300, dragStartW + dx);
    h.value = Math.max(200, dragStartH + dy);
  };

  const stopResize = () => {
    document.removeEventListener("mousemove", onResize);
    document.removeEventListener("mouseup", stopResize);
  };

  document.addEventListener("mousemove", onResize);
  document.addEventListener("mouseup", stopResize);
  e.preventDefault();
}

onUnmounted(() => {
  stopDrag();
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
