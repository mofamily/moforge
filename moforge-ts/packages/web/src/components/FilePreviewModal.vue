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
            <!-- #141：最小化——Tauri 桌面版走系统级窗口最小化；Web 版收起到主窗口左下角悬浮条 -->
            <button class="fpm-btn" @click="minimize" title="最小化到左下角">&#8211;</button>
            <button class="fpm-btn" @click="toggleMaximize" :title="isMax ? '还原' : '最大化'">
              {{ isMax ? 'R' : 'M' }}
            </button>
            <button class="fpm-btn" @click="$emit('close')" title="关闭">X</button>
          </div>
        </div>
        <!-- 弹窗主体：左侧「最近打开」列表（点击可切换预览文件）+ 右侧编辑器 -->
        <div class="fpm-body">
          <aside v-if="projectStore.recentFiles.length" class="fpm-recent">
            <div class="fpm-recent-title">📂 最近打开</div>
            <ul class="fpm-recent-list">
              <li
                v-for="f in projectStore.recentFiles"
                :key="f"
                class="fpm-recent-item"
                :class="{ active: f === filePath }"
                :title="f"
                @click="onSelectRecent(f)"
              >
                <span class="fpm-recent-name">{{ shortName(f) }}</span>
                <span class="fpm-recent-dir">{{ dirName(f) }}</span>
              </li>
            </ul>
          </aside>
          <div class="fpm-main">
            <!-- 问题5/§4.5.3：大文件提示 -->
            <div v-if="isLargeFile" class="fpm-warn">⚠️ 文件较大，可能影响性能</div>
            <div v-if="loading" class="fpm-loading">加载中...</div>
            <div v-else-if="error" class="fpm-error">{{ error }}</div>
            <template v-else>
              <!-- #141：渲染类格式提供「渲染 / 源码」切换 -->
              <div v-if="isRenderable" class="fpm-viewbar">
                <button :class="{ on: viewMode === 'preview' }" @click="viewMode = 'preview'">渲染</button>
                <button :class="{ on: viewMode === 'source' }" @click="viewMode = 'source'">源码</button>
              </div>

              <!-- #142：Markdown 渲染视图（markdown-it 解析 + GitHub 官方样式，暗色 Primer 变量覆盖） -->
              <div
                v-if="viewMode === 'preview' && renderKind === 'markdown'"
                class="fpm-md-host markdown-body"
                :class="{ dark: mdTheme === 'dark' }"
                v-html="renderedMd"
              ></div>

              <!-- HTML 渲染视图（沙箱 iframe） -->
              <iframe
                v-else-if="viewMode === 'preview' && renderKind === 'html'"
                class="fpm-frame"
                sandbox="allow-same-origin"
                :srcdoc="content"
              ></iframe>

              <!-- PDF 内嵌视图（Chromium 内置 viewer，raw 端点直出） -->
              <iframe
                v-else-if="viewMode === 'preview' && renderKind === 'pdf'"
                class="fpm-frame"
                :src="rawUrl"
              ></iframe>

              <!-- 图片 -->
              <img
                v-else-if="viewMode === 'preview' && renderKind === 'image'"
                class="fpm-img"
                :src="rawUrl"
                :alt="fileName"
              />

              <!-- #142：Word 高保真渲染（docx-preview 前端直渲 blob，分页/样式还原） -->
              <div v-else-if="viewMode === 'preview' && renderKind === 'docx'" class="fpm-render fpm-office">
                <div v-if="officeError" class="fpm-error">{{ officeError }}</div>
                <div v-show="!officeError" ref="docxRef" class="docx-host"></div>
              </div>

              <!-- #142：Excel 专业表格控件（x-data-spreadsheet 只读态，数据由 server SheetJS 解析） -->
              <div v-else-if="viewMode === 'preview' && renderKind === 'xlsx'" class="fpm-render fpm-office">
                <div v-if="officeError" class="fpm-error">{{ officeError }}</div>
                <div v-else-if="officeLoading" class="fpm-loading">解析中…</div>
                <div v-show="!officeError" ref="ssRef" class="ss-host"></div>
              </div>

              <!-- 源码视图（文本/代码/用户切到源码） -->
              <CodeEditor
                v-else
                :file-path="filePath"
                :content="content"
                compact
                @close="$emit('close')"
                @save="onSave"
              />
            </template>
          </div>
        </div>
        <div v-show="!isMax" class="fpm-resize fpm-resize-nw" @mousedown.stop="startResize('nw', $event)" />
        <div v-show="!isMax" class="fpm-resize fpm-resize-ne" @mousedown.stop="startResize('ne', $event)" />
        <div v-show="!isMax" class="fpm-resize fpm-resize-sw" @mousedown.stop="startResize('sw', $event)" />
        <div v-show="!isMax" class="fpm-resize fpm-resize-se" @mousedown.stop="startResize('se', $event)" />
      </div>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
import { ref, computed, watch, nextTick, onUnmounted } from "vue";
import { useProjectStore } from "../stores/project";
import { useSettingsStore } from "../stores/settings";
import { getAuthHeaders } from "../api/auth";
// #142：专业开源展示控件——markdown-it（VitePress/VuePress 同款 Markdown 解析内核）
// + github-markdown-css（GitHub 官方排版样式）；docx-preview（Word 高保真）、
// x-data-spreadsheet（Excel 表格）；pdf 走 Chromium 内置 viewer（iframe raw 直出）。
import MarkdownIt from "markdown-it";
import "github-markdown-css/github-markdown.css";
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

/** #142：emits 必须赋值给变量——此前 defineEmits 直接调用，minimize() 里引用 emit 报 ReferenceError */
const emit = defineEmits<{
  close: [];
  minimize: [];
}>();

const projectStore = useProjectStore();
const settingsStoreRef = useSettingsStore();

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
/** 最大化前的几何快照，用于「最大化 / 还原」切换（restore 时写回） */
const prevRect = ref<{ x: number; y: number; w: number; h: number } | null>(null);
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

/** #141：按扩展名判定渲染类别（md/html/pdf/图片/word/excel → 渲染视图；其余 → 源码） */
type RenderKind = "markdown" | "html" | "pdf" | "image" | "docx" | "xlsx" | "text";
const renderKind = computed<RenderKind>(() => {
  const n = fileName.value.toLowerCase();
  const ext = n.includes(".") ? n.split(".").pop()! : "";
  if (ext === "md" || ext === "markdown") return "markdown";
  if (ext === "html" || ext === "htm") return "html";
  if (ext === "pdf") return "pdf";
  if (["png", "jpg", "jpeg", "gif", "webp", "svg", "bmp"].includes(ext)) return "image";
  if (ext === "docx") return "docx";
  if (ext === "xlsx" || ext === "xls") return "xlsx";
  return "text";
});
const isRenderable = computed(() => renderKind.value !== "text");

/** #141：视图模式（渲染类格式默认「渲染」，可切「源码」；切文件时复位） */
const viewMode = ref<"preview" | "source">("preview");
watch(() => props.filePath, () => { viewMode.value = "preview"; });

/** #142：markdown-it 实例（VitePress 同款内核；html 允许原文嵌入，linkify 自动识别链接，typographer 排版优化） */
const mdIt = new MarkdownIt({ html: true, linkify: true, typographer: true, breaks: true });
const renderedMd = computed(() => (renderKind.value === "markdown" ? mdIt.render(content.value || "") : ""));

/** raw 端点：原始字节直出（pdf 内嵌/图片/office 解析） */
const rawUrl = computed(() => `/api/project/file?path=${encodeURIComponent(props.filePath)}&raw=1`);

/** #142：Markdown 预览主题跟随应用（system 按 data-theme 实际生效值） */
const mdTheme = computed<"dark" | "light">(() => {
  const t = settingsStoreRef.settings.theme;
  if (t === "system") {
    return document.documentElement.getAttribute("data-theme") === "dark" ? "dark" : "light";
  }
  return t === "dark" ? "dark" : "light";
});

/** #142：office 渲染状态与逻辑（docx-preview 前端直渲 / x-data-spreadsheet 控件） */
const docxRef = ref<HTMLElement | null>(null);
const ssRef = ref<HTMLElement | null>(null);
const officeError = ref("");
const officeLoading = ref(false);
async function renderOffice() {
  const kind = renderKind.value;
  if (kind !== "docx" && kind !== "xlsx") return;
  officeLoading.value = true;
  officeError.value = "";
  try {
    if (kind === "docx") {
      await renderDocx();
    } else {
      await renderXlsx();
    }
  } catch (e) {
    officeError.value = (e as Error).message || "预览失败";
  } finally {
    officeLoading.value = false;
  }
}

/** #142：docx 高保真渲染——docx-preview 前端直读 raw 字节（分页/样式还原，专业控件） */
async function renderDocx() {
  const { renderAsync } = await import("docx-preview");
  const res = await fetch(rawUrl.value, { headers: { ...getAuthHeaders() } });
  if (!res.ok) throw new Error("文件读取失败");
  const blob = await res.blob();
  await nextTick();
  const host = docxRef.value;
  if (!host) return;
  host.innerHTML = "";
  await renderAsync(blob, host, undefined, { inWrapper: true, ignoreWidth: false });
}

/** #142：xlsx 渲染——server SheetJS 解析为二维数据，x-data-spreadsheet 专业控件只读展示 */
async function renderXlsx() {
  const Spreadsheet = (await import("x-data-spreadsheet")).default;
  await import("x-data-spreadsheet/dist/xspreadsheet.css");
  const res = await fetch(`/api/project/file-preview?path=${encodeURIComponent(props.filePath)}`, { headers: { ...getAuthHeaders() } });
  const ct = String(res.headers.get("content-type") || "");
  if (!ct.includes("application/json")) throw new Error("server 未重启，excel 预览不可用");
  const d = (await res.json()) as { sheets?: Array<{ name: string; rows: string[][] }>; error?: string };
  if (!res.ok) throw new Error(d?.error || "解析失败");
  await nextTick();
  const host = ssRef.value;
  if (!host) return;
  host.innerHTML = "";
  const sheets = d.sheets || [];
  for (const sh of sheets) {
    const nameEl = document.createElement("div");
    nameEl.className = "pv-sheet-name";
    nameEl.textContent = sh.name;
    host.appendChild(nameEl);
    const grid = document.createElement("div");
    host.appendChild(grid);
    const rows: any = {};
    sh.rows.forEach((row, ri) => {
      rows[ri] = { cells: {} };
      row.forEach((v, ci) => {
        if (v != null && v !== "") rows[ri].cells[ci] = { text: String(v) };
      });
    });
    new Spreadsheet(grid, { mode: "read", showToolbar: false, showGridlines: true })
      .loadData({ name: sh.name, rows });
  }
}watch(
  () => [props.filePath, viewMode.value, props.visible] as const,
  ([fp, vm, vis]) => {
    if (vis && vm === "preview" && fp && (renderKind.value === "docx" || renderKind.value === "xlsx")) renderOffice();
  },
);

/** #141：最小化——Tauri 桌面版走系统级窗口最小化；Web 版交由父级收进左下角悬浮条 */
function minimize() {
  const tauri = (window as any).__TAURI_INTERNALS__;
  if (tauri?.invoke) {
    tauri.invoke("plugin:window|minimize", { label: "main" }).catch(() => emit("minimize"));
    return;
  }
  emit("minimize");
}

/** 问题5/§4.5.3：从路径取末段用于「最近打开」列表展示 */
function shortName(path: string): string {
  const parts = path.split("/");
  return parts[parts.length - 1] || path;
}

/** 左侧「最近打开」列表：取父目录用于副标题展示（末段文件名由 shortName 展示）。 */
function dirName(path: string): string {
  const parts = path.split("/");
  return parts.length > 1 ? parts.slice(0, -1).join("/") : "";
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

/**
 * 切换最大化 / 还原：最大化时记录当前几何并铺满视口；还原时写回快照。
 * 标题栏双击与右上角 M/R 按钮均触发；最大化态下拖拽/缩放已被 startDrag/startResize 拦截。
 */
function toggleMaximize() {
  if (isMax.value) {
    if (prevRect.value) {
      x.value = prevRect.value.x;
      y.value = prevRect.value.y;
      w.value = prevRect.value.w;
      h.value = prevRect.value.h;
      prevRect.value = null;
    }
    isMax.value = false;
  } else {
    prevRect.value = { x: x.value, y: y.value, w: w.value, h: h.value };
    x.value = 0;
    y.value = 0;
    w.value = window.innerWidth;
    h.value = window.innerHeight;
    isMax.value = true;
  }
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
  flex-direction: row;
  min-height: 0;
}

/* 左侧「最近打开」列表（替代原先顶部的下拉，改为常驻侧栏展示最近预览的文件） */
.fpm-recent {
  width: 190px;
  flex-shrink: 0;
  display: flex;
  flex-direction: column;
  background: var(--bg-secondary);
  border-right: 1px solid var(--border);
  overflow: hidden;
}
.fpm-recent-title {
  font-size: 11px;
  font-weight: 600;
  color: var(--text-secondary);
  padding: 8px 10px 6px;
  flex-shrink: 0;
}
.fpm-recent-list {
  list-style: none;
  margin: 0;
  padding: 0 4px 6px;
  overflow-y: auto;
  flex: 1;
}
.fpm-recent-item {
  display: flex;
  flex-direction: column;
  gap: 1px;
  padding: 5px 8px;
  border-radius: var(--radius);
  cursor: pointer;
}
.fpm-recent-item:hover {
  background: var(--bg-hover);
}
.fpm-recent-item.active {
  background: rgba(var(--accent-rgb), 0.14);
}
.fpm-recent-name {
  font-size: 12px;
  color: var(--text-primary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.fpm-recent-item.active .fpm-recent-name {
  color: var(--accent);
  font-weight: 500;
}
.fpm-recent-dir {
  font-size: 10px;
  color: var(--text-muted);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* 右侧主区（提示条 + 加载/错误/编辑器） */
.fpm-main {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

/* 问题5/§4.5.3：大文件提示 */
.fpm-warn {
  padding: 4px 12px;
  font-size: 12px;
  color: var(--warning, #e0a000);
  background: rgba(240, 180, 40, 0.1);
  border-bottom: 1px solid var(--border);
  flex-shrink: 0;
}

.fpm-loading, .fpm-error {
  flex: 1;
  display: flex;
  align-items: center;
  justify-content: center;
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
  z-index: 6;
  opacity: 0;
  transition: opacity 0.12s;
}
.fpm-dialog:hover .fpm-resize {
  opacity: 0.55;
}
.fpm-resize:hover {
  opacity: 1;
  background: rgba(var(--accent-rgb), 0.35);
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

/* #141：渲染视图（md/html/pdf/图片/office）+ 视图切换 + office 降级 */
.fpm-viewbar {
  display: flex;
  gap: 0;
  border: 1px solid var(--border);
  border-radius: 8px;
  overflow: hidden;
  width: fit-content;
  margin-bottom: 8px;
}
.fpm-viewbar button {
  border: none;
  background: var(--bg-input);
  color: var(--text-secondary);
  font-size: 12px;
  padding: 5px 14px;
  cursor: pointer;
}
.fpm-viewbar button + button {
  border-left: 1px solid var(--border);
}
.fpm-viewbar button.on {
  background: rgba(var(--accent-rgb), 0.12);
  color: var(--accent);
  font-weight: 600;
}
.fpm-render {
  flex: 1;
  overflow: auto;
  padding: 16px 20px;
  background: var(--bg-primary);
  color: var(--text-primary);
  font-size: 13.5px;
  line-height: 1.75;
}
.fpm-frame {
  flex: 1;
  width: 100%;
  border: none;
  background: #fff;
}
.fpm-img {
  max-width: 100%;
  max-height: 100%;
  object-fit: contain;
  margin: auto;
}
.fpm-office .office-html {
  background: #fff;
  color: #222;
  padding: 12px;
  border-radius: 8px;
}
.fpm-office .office-html table {
  border-collapse: collapse;
  margin: 8px 0 16px;
}
.fpm-office .office-html td,
.fpm-office .office-html th {
  border: 1px solid #ccc;
  padding: 4px 8px;
  font-size: 12px;
}
.pv-sheet-name {
  font-size: 13px;
  margin: 14px 0 4px;
}

/* #142：专业预览控件宿主 */
.fpm-md-host {
  flex: 1;
  overflow: auto;
  padding: 4px;
}
.fpm-md-host .md-editor-preview-wrapper {
  padding: 4px 12px;
}
.docx-host {
  background: #f5f5f5;
  padding: 8px 0;
  min-height: 200px;
}
.ss-host {
  min-height: 240px;
}
.pv-sheet-name {
  font-size: 13px;
  font-weight: 600;
  margin: 12px 0 6px;
  color: var(--text-primary);
}

/* #142：markdown-it + github-markdown-css 渲染宿主 */
.fpm-md-host {
  flex: 1;
  overflow: auto;
  padding: 16px 24px;
  font-size: 14px;
}
.fpm-md-host.markdown-body {
  max-width: 100%;
}
/* #164：此处原有一段 .fpm-md-host.markdown-body.dark 的 Primer 变量覆盖，从未生效——
   选择器要求 .dark 落在元素本身，而 applyTheme 把 .dark 写在 <html> 上；且用的是 v4 旧变量名
   （--color-canvas-default 等），github-markdown-css v5 消费的是 --bgColor-* / --fgColor-*。
   深色适配统一由 styles/main-v3.css 的 [data-theme="dark"] .markdown-body 承担。
 */
</style>
