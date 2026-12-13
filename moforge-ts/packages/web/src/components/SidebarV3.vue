<template>
  <aside
    class="sidebar-v3"
    :style="{ width: collapsed ? '0px' : width + 'px', minWidth: collapsed ? '0' : '200px' }"
  >
    <div v-show="!collapsed" class="sidebar-inner">
      <div class="sidebar-brand">
        <div class="brand">
          <!-- 品牌视觉规范 §2：朱砂底 + 宣纸墨滴（方印孔），侧栏 20px 用含底版 -->
          <svg width="20" height="20" viewBox="0 0 96 96" role="img" aria-label="墨坊">
            <defs>
              <linearGradient id="sidebarBg" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0" stop-color="#AB4A2C" />
                <stop offset="1" stop-color="#8C3620" />
              </linearGradient>
            </defs>
            <rect width="96" height="96" rx="21.6" fill="url(#sidebarBg)" />
            <path fill-rule="evenodd" d="M48 18 C42 32 24 46 24 63 C24 77 34 86 48 86 C62 86 72 77 72 63 C72 46 54 32 48 18 Z M40 57 H56 V72 H40 Z" fill="#F6EFE4" />
          </svg>
          <span class="brand-name">{{ BRAND.name }}</span>
          <span class="brand-badge">V3</span>
        </div>
        <el-button class="new-task-btn" size="small" type="primary" @click="$emit('newTask')">
          <el-icon><Plus /></el-icon> 新任务
        </el-button>
      </div>

      <!-- 会话区（可折叠） -->
      <div class="sb-section" :style="sessionSectionStyle">
        <div class="sb-section-header" @click="toggleSession">
          <el-icon><ChatDotRound /></el-icon>
          <span class="sb-section-title">会话</span>
          <span class="sb-section-count">{{ sessionStore.sessions.length }}</span>
          <el-icon class="sb-section-arrow" :class="{ collapsed: sessionCollapsed }">
            <ArrowDown />
          </el-icon>
        </div>
        <div v-show="!sessionCollapsed" class="sb-section-body">
          <SessionList />
        </div>
      </div>

      <!-- 水平拖动条 -->
      <div class="h-resize-handle" @mousedown="startHResize($event)"></div>

      <!-- 项目文件区（可折叠） -->
      <div class="sb-section sb-files" :style="fileSectionStyle">
        <div class="sb-section-header" @click="toggleFiles">
          <el-icon><Folder /></el-icon>
          <span class="sb-section-title">项目文件</span>
          <span class="sb-section-actions">
            <button class="sb-header-btn" title="刷新文件列表" @click.stop="refreshFiles">
              <el-icon><Refresh /></el-icon>
            </button>
            <button
              v-if="projectStore.rootPath"
              class="sb-header-btn"
              title="在资源管理器中打开"
              @click.stop="openFilesDir"
            >
              <el-icon><FolderOpened /></el-icon>
            </button>
          </span>
          <el-icon class="sb-section-arrow" :class="{ collapsed: filesCollapsed }">
            <ArrowDown />
          </el-icon>
        </div>
      <div v-show="!filesCollapsed" class="sb-section-body">
        <FileTree @request-picker="$emit('request-picker')" />
      </div>
      </div>
    </div>

    <!-- 收起态：悬浮预览抽屉（鼠标靠近左缘即预览，不用点击展开） -->
    <div v-if="collapsed" class="sb-hover-strip" @mouseenter="drawerOpen = true" @mouseleave="drawerOpen = false"></div>
    <div
      v-if="collapsed && drawerOpen"
      class="sb-drawer"
      @mouseenter="drawerOpen = true"
      @mouseleave="drawerOpen = false"
      @click="emit('expand')"
    >
      <div class="sidebar-inner">
        <div class="sidebar-brand">
          <div class="brand">
            <!-- 品牌视觉规范 §2：朱砂底 + 宣纸墨滴（方印孔），侧栏 20px 用含底版 -->
            <svg width="20" height="20" viewBox="0 0 96 96" role="img" aria-label="墨坊">
              <defs>
                <linearGradient id="sidebarBgDrawer" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0" stop-color="#AB4A2C" />
                  <stop offset="1" stop-color="#8C3620" />
                </linearGradient>
              </defs>
              <rect width="96" height="96" rx="21.6" fill="url(#sidebarBgDrawer)" />
              <path fill-rule="evenodd" d="M48 18 C42 32 24 46 24 63 C24 77 34 86 48 86 C62 86 72 77 72 63 C72 46 54 32 48 18 Z M40 57 H56 V72 H40 Z" fill="#F6EFE4" />
            </svg>
            <span class="brand-name">{{ BRAND.name }}</span>
            <span class="brand-badge">V3</span>
          </div>
          <el-button class="new-task-btn" size="small" type="primary" @click="$emit('newTask')">
            <el-icon><Plus /></el-icon> 新任务
          </el-button>
        </div>

        <!-- 会话区（可折叠） -->
        <div class="sb-section" :style="sessionSectionStyle">
          <div class="sb-section-header" @click="toggleSession">
            <el-icon><ChatDotRound /></el-icon>
            <span class="sb-section-title">会话</span>
            <span class="sb-section-count">{{ sessionStore.sessions.length }}</span>
            <el-icon class="sb-section-arrow" :class="{ collapsed: sessionCollapsed }">
              <ArrowDown />
            </el-icon>
          </div>
          <div v-show="!sessionCollapsed" class="sb-section-body">
            <SessionList />
          </div>
        </div>

        <!-- 项目文件区（可折叠） -->
        <div class="sb-section sb-files" :style="fileSectionStyle">
          <div class="sb-section-header" @click="toggleFiles">
            <el-icon><Folder /></el-icon>
            <span class="sb-section-title">项目文件</span>
            <span class="sb-section-actions">
              <button class="sb-header-btn" title="刷新文件列表" @click.stop="refreshFiles">
                <el-icon><Refresh /></el-icon>
              </button>
              <button
                v-if="projectStore.rootPath"
                class="sb-header-btn"
                title="在资源管理器中打开"
                @click.stop="openFilesDir"
              >
                <el-icon><FolderOpened /></el-icon>
              </button>
            </span>
            <el-icon class="sb-section-arrow" :class="{ collapsed: filesCollapsed }">
              <ArrowDown />
            </el-icon>
          </div>
          <div v-show="!filesCollapsed" class="sb-section-body">
            <FileTree @request-picker="$emit('request-picker')" />
          </div>
        </div>
      </div>
    </div>
  </aside>
</template>

<script setup lang="ts">
import { ref, computed } from "vue";
import { ElMessage } from "element-plus";
import { Plus, ChatDotRound, Folder, ArrowDown, Refresh, FolderOpened } from "@element-plus/icons-vue";
import SessionList from "./SessionList.vue";
import FileTree from "./FileTree.vue";
import { useSessionStore } from "../stores/session";
import { useProjectStore } from "../stores/project";
import { sessionApi } from "../api/session";
import { BRAND } from "../config/brand";

/**
 * SidebarV3 —— V3 左侧侧边栏（终态：会话列表 + 项目文件，上下可折叠/可拖动）。
 * 会话区与项目文件区以可拖动水平分隔条分割，均可单独折叠；高度持久化到 localStorage。
 */
const props = defineProps<{
  width: number;
  collapsed: boolean;
}>();

const emit = defineEmits<{
  newTask: [];
  'request-picker': [];
  /** 收起态抽屉被点击：请求父级展开侧边栏 */
  expand: [];
}>();

const sessionStore = useSessionStore();
const projectStore = useProjectStore();

/** 刷新「项目文件」区的文件树（纯前端，调用已有 store 方法）。 */
function refreshFiles() {
  projectStore.loadFileTree();
}

/** 在资源管理器中打开当前项目根目录。 */
async function openFilesDir() {
  if (!projectStore.rootPath) return;
  try {
    await sessionApi.openInExplorer(projectStore.rootPath, sessionStore.activeSessionId || undefined);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    ElMessage.error(`打开目录失败：${msg}`);
    console.error("打开目录失败", e);
  }
}

const MIN_FILE_HEIGHT = 140;
const MAX_FILE_RATIO = 0.7;
const DEFAULT_FILE_RATIO = 0.38;

const sessionCollapsed = ref(localStorage.getItem("v3-session-collapsed") === "true");
const filesCollapsed = ref(localStorage.getItem("v3-files-collapsed") === "true");
/** 收起态悬浮抽屉开关 */
const drawerOpen = ref(false);
const fileRatio = ref(loadFileRatio());
const containerHeight = ref(0);

const sessionSectionStyle = computed(() => ({
  flex: sessionCollapsed.value
    ? "0 0 auto"
    : filesCollapsed.value
      ? "1 1 0%"
      : `${1 - fileRatio.value} 1 0%`,
  minHeight: sessionCollapsed.value ? "auto" : "140px",
  overflow: "hidden",
  display: "flex",
  flexDirection: "column",
}));

const fileSectionStyle = computed(() => ({
  flex: filesCollapsed.value
    ? "0 0 auto"
    : sessionCollapsed.value
      ? "1 1 0%"
      : `${fileRatio.value} 1 0%`,
  minHeight: filesCollapsed.value ? "auto" : `${MIN_FILE_HEIGHT}px`,
  overflow: "hidden",
  display: "flex",
  flexDirection: "column",
}));

function loadFileRatio(): number {
  const saved = localStorage.getItem("v3-file-ratio");
  return saved ? parseFloat(saved) : DEFAULT_FILE_RATIO;
}

function saveFileRatio() {
  localStorage.setItem("v3-file-ratio", String(fileRatio.value));
}

function toggleSession() {
  sessionCollapsed.value = !sessionCollapsed.value;
  localStorage.setItem("v3-session-collapsed", String(sessionCollapsed.value));
}

function toggleFiles() {
  filesCollapsed.value = !filesCollapsed.value;
  localStorage.setItem("v3-files-collapsed", String(filesCollapsed.value));
}

function startHResize(e: MouseEvent) {
  const sidebar = document.querySelector(".sidebar-v3 .sidebar-inner") as HTMLElement | null;
  if (!sidebar) return;
  containerHeight.value = sidebar.clientHeight;
  const brandHeight = sidebar.querySelector(".sidebar-brand")?.clientHeight || 0;
  const availableHeight = containerHeight.value - brandHeight - 8; // 8 for handle gap

  let startY = e.clientY;
  let startRatio = fileRatio.value;

  function onMove(ev: MouseEvent) {
    const delta = ev.clientY - startY;
    const ratioDelta = delta / availableHeight;
    // 拖动方向修正（2026-09-16）：分隔条向下拖 -> 上方(会话)变大、下方(文件)变小，符合直觉
    let newRatio = startRatio - ratioDelta;
    const minRatio = MIN_FILE_HEIGHT / availableHeight;
    const maxRatio = MAX_FILE_RATIO;
    newRatio = Math.max(minRatio, Math.min(maxRatio, newRatio));
    fileRatio.value = newRatio;
  }

  function onUp() {
    document.removeEventListener("mousemove", onMove);
    document.removeEventListener("mouseup", onUp);
    document.body.style.cursor = "";
    document.body.style.userSelect = "";
    saveFileRatio();
  }

  document.addEventListener("mousemove", onMove);
  document.addEventListener("mouseup", onUp);
  document.body.style.cursor = "row-resize";
  document.body.style.userSelect = "none";
  e.preventDefault();
}
</script>

<style scoped>
.sidebar-v3 {
  display: flex;
  flex-direction: column;
  border-right: 1px solid var(--border);
  background: var(--bg-secondary);
  overflow: hidden;
  transition: width 0.05s;
  flex-shrink: 0;
  user-select: none;
}
.sidebar-inner {
  display: flex;
  flex-direction: column;
  height: 100%;
  overflow: hidden;
  width: 100%;
}
.sidebar-brand {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 10px 12px;
  border-bottom: 1px solid var(--border);
  flex-shrink: 0;
}
.brand {
  display: flex;
  align-items: center;
  gap: 8px;
}
.brand-name {
  font-size: 15px;
  font-weight: 700;
  color: var(--text-primary);
  letter-spacing: -0.3px;
}
.brand-badge {
  font-size: 10px;
  font-weight: 700;
  color: var(--bg-tertiary);
  background: var(--accent);
  border-radius: 4px;
  padding: 1px 5px;
}
.new-task-btn {
  display: flex;
  align-items: center;
  gap: 2px;
}

.sb-section {
  display: flex;
  flex-direction: column;
  overflow: hidden;
}
.sb-section-header {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 12px;
  flex-shrink: 0;
  cursor: pointer;
  transition: background 0.15s;
  border-bottom: 1px solid var(--border);
  font-size: 12px;
  color: var(--text-muted);
  font-weight: 600;
}
.sb-section-header:hover {
  background: var(--bg-input);
  color: var(--text-secondary);
}
.sb-section-title {
  flex: 1;
  text-transform: uppercase;
  letter-spacing: 0.5px;
}
.sb-section-count {
  background: var(--bg-input);
  color: var(--text-secondary);
  padding: 1px 5px;
  border-radius: 999px;
  font-size: 10px;
  font-weight: 700;
}
.sb-section-actions {
  display: flex;
  align-items: center;
  gap: 4px;
  margin-left: auto;
}
.sb-header-btn {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  border: none;
  background: none;
  color: var(--text-muted);
  border-radius: 4px;
  cursor: pointer;
  transition: background 0.15s, color 0.15s;
}
.sb-header-btn:hover {
  background: var(--bg-input);
  color: var(--text-primary);
}

.sb-section-arrow {
  transition: transform 0.2s;
}
.sb-section-arrow.collapsed {
  transform: rotate(-90deg);
}
.sb-section-body {
  flex: 1;
  overflow: hidden;
  display: flex;
  flex-direction: column;
  min-height: 0;
}
.sb-files {
  border-top: 1px solid var(--border);
}
.sb-files :deep(.file-tree) {
  flex: 1;
  min-height: 0;
  overflow: hidden;
  border-bottom: none;
}
.sb-files :deep(.ft-header) {
  display: none;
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

/* 收起态：悬浮预览抽屉 */
.sb-hover-strip {
  position: fixed;
  left: 0;
  top: 0;
  bottom: 0;
  width: 14px;
  z-index: 1200;
}
.sb-drawer {
  position: fixed;
  left: 0;
  top: 0;
  bottom: 0;
  width: v-bind("(props.width < 220 ? 220 : props.width) + 'px'");
  z-index: 1201;
  background: var(--bg-card);
  border-right: 1px solid var(--border);
  box-shadow: 8px 0 24px rgba(0, 0, 0, 0.35);
  overflow: hidden;
  cursor: pointer;
  animation: sb-drawer-in 0.18s ease-out;
}
@keyframes sb-drawer-in {
  from { transform: translateX(-12px); opacity: 0.4; }
  to { transform: translateX(0); opacity: 1; }
}
.sb-drawer .sidebar-inner {
  height: 100%;
  overflow-y: auto;
}
</style>
