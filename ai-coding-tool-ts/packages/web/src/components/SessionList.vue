<template>
  <div class="session-list">
    <!-- 顶部搜索过滤（纯前端，按会话名匹配） -->
    <div class="sl-toolbar">
      <div class="sl-search">
        <el-icon class="sl-search-icon"><Search /></el-icon>
        <input
          v-model="searchText"
          class="sl-search-input"
          type="text"
          placeholder="搜索会话…"
          @click.stop
        />
        <button v-if="searchText" class="sl-search-clear" title="清除" @click.stop="searchText = ''">×</button>
      </div>
    </div>

    <div class="sl-items">
      <div
        v-for="session in filteredSessions"
        :key="session.id"
        class="sl-item"
        :class="[sessionClass(session.id), { 'menu-open': menuOpenId === session.id }]"
        @click="switchSession(session.id)"
        @dblclick="startRename(session)"
      >
        <div class="sl-item-icon">C</div>
        <div class="sl-item-info">
          <div class="sl-item-title-row">
            <div class="sl-item-name" v-if="renamingId !== session.id">
              {{ session.name || "未命名会话" }}
            </div>
            <input
              v-else
              :ref="(el) => { renameInput = el as HTMLInputElement | null }"
              v-model="renameText"
              class="sl-item-input"
              @blur="finishRename(session.id)"
              @keydown.enter="finishRename(session.id)"
              @keydown.escape="renamingId = null"
            />
            <div
              v-if="session.id === sessionStore.activeSessionId && hasActivePlan"
              class="sl-progress-chip"
              :class="{ 'is-failed': taskState === 'failed', 'is-paused': taskState === 'paused' }"
            >
              {{ taskDoneCount }}/{{ taskTotal }}
            </div>
          </div>
          <div class="sl-item-meta">
            <span class="sl-item-path" :title="session.projectPath || '未绑定目录'">{{ session.projectPath || '未绑定目录' }}</span>
            <span class="sl-item-count">{{ session.messageCount }} 条消息</span>
          </div>
          <div
            v-if="session.workspaceDir && session.workspaceDir !== session.projectPath"
            class="sl-item-meta sl-item-taskdir"
            :title="session.workspaceDir"
          >
            └ {{ taskDirName(session) }}
          </div>
          <div class="sl-item-time">{{ formatRelativeTime(session.updatedAt) }}</div>
        </div>

        <!-- 操作区：仅当鼠标移到「⋯」位置时才展开操作菜单（不再整行悬停即展开） -->
        <div class="sl-actions" @mouseenter="openMenu(session.id)" @mouseleave="closeMenu">
          <button
            class="sl-more-btn"
            :class="{ 'is-open': menuOpenId === session.id }"
            title="更多操作"
            @click.stop
          >⋯</button>

          <!-- 下拉操作菜单 -->
          <div v-if="menuOpenId === session.id" class="sl-menu" @click.stop>
            <button class="sl-menu-item" @click.stop="openDir(session)">
              <el-icon><FolderOpened /></el-icon><span>打开目录</span>
            </button>
            <button class="sl-menu-item" @click.stop="startRename(session)">
              <el-icon><Edit /></el-icon><span>重命名</span>
            </button>
            <template v-if="confirmDeleteId !== session.id">
              <button class="sl-menu-item sl-menu-danger" @click.stop="confirmDeleteId = session.id">
                <el-icon><Delete /></el-icon><span>删除</span>
              </button>
            </template>
            <div v-else class="sl-menu-confirm">
              <span class="sl-menu-confirm-text">确认删除？</span>
              <div class="sl-menu-confirm-actions">
                <button class="sl-menu-confirm-yes" @click.stop="doDelete(session.id)">删除</button>
                <button class="sl-menu-confirm-no" @click.stop="confirmDeleteId = null">取消</button>
              </div>
            </div>
          </div>
        </div>
      </div>

      <!-- 菜单展开时遮挡其余区域，点击关闭 -->
      <div v-if="menuOpenId" class="sl-menu-backdrop" @click="closeAll"></div>

      <div v-if="filteredSessions.length === 0" class="sl-empty">
        {{ searchText ? "无匹配的会话" : "暂无会话" }}
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, nextTick } from "vue";
import { ElMessage } from "element-plus";
import { Search, FolderOpened, Edit, Delete } from "@element-plus/icons-vue";
import { useSessionStore } from "../stores/session";
import { useTaskStore } from "../stores/task";
import { sessionApi } from "../api/session";
import type { SessionInfo } from "../api/session";

/**
 * 会话列表 — 渲染会话侧边栏：列表项点击切换会话、双击/菜单重命名、菜单删除（带确认）、
 * 菜单打开目录、顶部搜索过滤、展示最后活跃时间。
 *
 * 额外能力：当前激活会话项展示其任务执行进度（done/total，与右侧任务拆分同步），
 * 并依据任务状态给激活项叠加光晕/扫光（执行中）/异常色（失败）/暂停色（暂停）效果。
 */

const sessionStore = useSessionStore();
const taskStore = useTaskStore();

/**
 * 取任务隔离子目录（层2）的末级目录名用于展示。
 * 完整路径过长，仅显示 `task-YYYYMMDD-HHMMSS-<slug>` 尾段；完整路径放 title 悬浮提示。
 */
function taskDirName(session: SessionInfo): string {
  const dir = session.workspaceDir || "";
  const parts = dir.replace(/\\/g, "/").split("/").filter(Boolean);
  return parts[parts.length - 1] || dir;
}

const hasActivePlan = computed(() => !!taskStore.plan && taskStore.steps.length > 0);
const taskTotal = computed(() => taskStore.steps.length);
// #143b（#149 落实，此前脚本中断未落盘）：done 只算 completed——把 failed/skipped 也计入
//「完成」导致会话项显示 47/47（实际 7 完成、40 跳过/失败），语义误导；与 TaskPanel 同口径。
const taskDoneCount = computed(
  () => taskStore.steps.filter((s) => s.status === "completed").length
);
const taskState = computed<"idle" | "running" | "failed" | "paused">(() => {
  if (!hasActivePlan.value) return "idle";
  // 失败优先于暂停：后端 task_pause 仅在步骤失败耗尽时下发，本质上是失败态，
  // 故失败应渲染红色异常光晕而非琥珀色暂停光晕（避免用户此前抱怨的"黄色"）。
  if (taskStore.steps.some((s) => s.status === "failed")) return "failed";
  if (taskStore.paused) return "paused";
  if (taskStore.steps.some((s) => s.status === "running")) return "running";
  return "idle";
});

/** 会话项类名：激活态 + 任务执行态（仅激活项生效） */
function sessionClass(id: string) {
  const classes: Record<string, boolean> = {
    active: sessionStore.activeSessionId === id,
  };
  if (sessionStore.activeSessionId === id) {
    classes["task-running"] = taskState.value === "running";
    classes["task-failed"] = taskState.value === "failed";
    classes["task-paused"] = taskState.value === "paused";
  }
  return classes;
}

/** 顶部搜索关键字（按会话名过滤，纯前端） */
const searchText = ref("");
const filteredSessions = computed(() => {
  const q = searchText.value.trim().toLowerCase();
  if (!q) return sessionStore.sessions;
  return sessionStore.sessions.filter((s) => (s.name || "").toLowerCase().includes(q));
});

/** 操作菜单 / 删除确认状态 */
const menuOpenId = ref<string | null>(null);
const confirmDeleteId = ref<string | null>(null);

/** 悬停「⋯」操作区时展开操作菜单（不再整行悬停即展开；鼠标移出操作区后由 closeMenu 关闭） */
function openMenu(id: string) {
  menuOpenId.value = id;
  confirmDeleteId.value = null;
}

function closeMenu() {
  menuOpenId.value = null;
  confirmDeleteId.value = null;
}

function closeAll() {
  menuOpenId.value = null;
  confirmDeleteId.value = null;
}

/** 在系统文件管理器中打开会话绑定的目录。
 * 与后端 agent cwd 对齐：优先打开层1 projectPath（选中的项目根），workspaceDir（层2 任务子目录）仅作逻辑分组、不作为 cwd，故仅作回退。 */
async function openDir(session: SessionInfo) {
  const target = session.projectPath || session.workspaceDir;
  if (!target) return;
  closeAll();
  try {
    const res = await sessionApi.openInExplorer(target);
    if (res.isEmpty) {
      ElMessage.info("目录已打开，但当前为空（该会话可能尚未在此目录产生文件）");
    }
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    ElMessage.error(`打开目录失败：${msg}`);
    console.error("打开目录失败", e);
  }
}

/** 确认删除：复用已有 deleteSession（走 DELETE /workspaces/:id） */
function doDelete(id: string) {
  sessionStore.deleteSession(id);
  closeAll();
}

const renamingId = ref<string | null>(null);
const renameText = ref("");
const renameInput = ref<HTMLInputElement | null>(null);

async function switchSession(id: string) {
  // 不再对已激活会话早退：点击当前会话也重新加载消息/任务/文件树，确保会话记录正常展示
  await sessionStore.switchSession(id);
}

// 进入重命名态：关闭菜单，记录 id 与初始名，下一帧聚焦并全选输入框
function startRename(session: SessionInfo) {
  closeAll();
  renamingId.value = session.id;
  renameText.value = session.name;
  nextTick(() => {
    renameInput.value?.focus();
    renameInput.value?.select();
  });
}

// 提交重命名（回车或失焦），空值则取消
function finishRename(id: string) {
  if (renameText.value.trim()) {
    sessionStore.updateSessionName(id, renameText.value.trim());
  }
  renamingId.value = null;
}

/** 相对时间展示：刚刚 / X 分钟前 / X 小时前 / X 天前 / MM-DD */
function formatRelativeTime(iso?: string): string {
  if (!iso) return "";
  const t = new Date(iso).getTime();
  if (isNaN(t)) return "";
  const diff = Date.now() - t;
  const min = 60 * 1000;
  const hour = 60 * min;
  const day = 24 * hour;
  if (diff < min) return "刚刚";
  if (diff < hour) return `${Math.floor(diff / min)} 分钟前`;
  if (diff < day) return `${Math.floor(diff / hour)} 小时前`;
  if (diff < 7 * day) return `${Math.floor(diff / day)} 天前`;
  const d = new Date(t);
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${mm}-${dd}`;
}
</script>

<style scoped>
.session-list {
  flex: 1;
  overflow: hidden;
  display: flex;
  flex-direction: column;
}

.sl-items {
  flex: 1;
  overflow-y: auto;
  padding: 8px;
}

.sl-item {
  position: relative;
  display: flex;
  align-items: center;
  padding: 8px;
  border-radius: 6px;
  cursor: pointer;
  gap: 8px;
  transition: background 0.15s, color 0.15s, box-shadow 0.2s, border-color 0.15s;
  margin-bottom: 2px;
  border: 1px solid transparent;
}

/* 菜单展开时解除裁剪并抬升层级，避免被激活项跑马灯动画的 overflow:hidden 切掉，也被后续会话项盖住 */
.sl-item.menu-open {
  overflow: visible !important;
  z-index: 40;
}

/* 名称 + 进度 chip 同行排列 */
.sl-item-title-row {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  width: 100%;
}

/* 当前会话任务进度 chip，如 5/10，与右侧任务拆分同步 */
.sl-progress-chip {
  flex-shrink: 0;
  font-size: 11px;
  font-weight: 600;
  line-height: 1;
  color: var(--accent);
  background: rgba(123, 162, 247, 0.18);
  border-radius: 10px;
  padding: 2px 7px;
}
.sl-progress-chip.is-failed {
  color: var(--danger);
  background: rgba(243, 139, 168, 0.18);
}
.sl-progress-chip.is-paused {
  color: #d9a441;
  background: rgba(249, 226, 175, 0.22);
}

.sl-item:hover {
  background: var(--bg-input);
}

.sl-item.active {
  background: rgba(123, 162, 247, 0.18);
  border-color: rgba(123, 162, 247, 0.45);
  color: var(--text-primary);
}

.sl-item.active .sl-item-icon {
  background: rgba(123, 162, 247, 0.25);
  color: var(--accent);
}

/* —— 激活会话的任务执行态光晕 —— */
/* 执行中：蓝色光晕 + 扫光动画 */
.sl-item.active.task-running {
  overflow: hidden;
  border-color: rgba(123, 162, 247, 0.55);
  box-shadow: 0 0 0 1px rgba(123, 162, 247, 0.5), 0 0 12px 2px rgba(123, 162, 247, 0.45);
  animation: sl-glow-pulse 1.8s ease-in-out infinite;
}
.sl-item.active.task-running::after {
  content: "";
  position: absolute;
  top: 0;
  left: -60%;
  width: 60%;
  height: 100%;
  background: linear-gradient(90deg, transparent, rgba(255, 255, 255, 0.35), transparent);
  animation: sl-sweep 1.8s linear infinite;
  pointer-events: none;
}
@keyframes sl-glow-pulse {
  0% { box-shadow: 0 0 0 1px rgba(123, 162, 247, 0.5), 0 0 8px 1px rgba(123, 162, 247, 0.35); }
  50% { box-shadow: 0 0 0 1px rgba(123, 162, 247, 0.75), 0 0 18px 5px rgba(123, 162, 247, 0.6); }
  100% { box-shadow: 0 0 0 1px rgba(123, 162, 247, 0.5), 0 0 8px 1px rgba(123, 162, 247, 0.35); }
}
@keyframes sl-sweep {
  0% { left: -60%; }
  100% { left: 120%; }
}

/* 失败：异常红色光晕（不扫光） */
.sl-item.active.task-failed {
  border-color: rgba(243, 139, 168, 0.65);
  box-shadow: 0 0 0 1px rgba(243, 139, 168, 0.5), 0 0 12px 2px rgba(243, 139, 168, 0.4);
}

/* 暂停：琥珀色光晕（不扫光） */
.sl-item.active.task-paused {
  border-color: rgba(249, 226, 175, 0.8);
  box-shadow: 0 0 0 1px rgba(249, 226, 175, 0.6), 0 0 10px 2px rgba(249, 226, 175, 0.4);
}

.sl-item-icon {
  width: 28px;
  height: 28px;
  border-radius: 6px;
  background: var(--bg-input);
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 12px;
  font-weight: 700;
  color: var(--text-muted);
  flex-shrink: 0;
  transition: background 0.15s, color 0.15s;
}

.sl-item-info {
  flex: 1;
  min-width: 0;
}

.sl-item-name {
  flex: 1;
  min-width: 0;
  font-size: 13px;
  font-weight: 500;
  color: var(--text-primary);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.sl-item.active .sl-item-name {
  color: var(--text-primary);
  font-weight: 600;
}

.sl-item-input {
  background: var(--bg-input);
  border: 1px solid var(--accent);
  border-radius: 3px;
  color: var(--text-primary);
  font-size: 13px;
  padding: 2px 6px;
  width: 100%;
  outline: none;
}

.sl-item-meta {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 11px;
  color: var(--text-muted);
  margin-top: 2px;
}
.sl-item-path {
  flex: 1;
  min-width: 0;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.sl-item-count {
  flex-shrink: 0;
  white-space: nowrap;
  margin-left: auto;
  color: var(--text-secondary);
}

.sl-item.active .sl-item-meta {
  color: var(--text-secondary);
}

/* 层2 任务隔离子目录（两层目录展示，§2.5）：更弱化的次级信息 */
.sl-item-taskdir {
  opacity: 0.75;
  font-size: 10px;
}

.sl-item-time {
  font-size: 10px;
  color: var(--text-muted);
  margin-top: 2px;
  opacity: 0.85;
}

/* 顶部搜索栏 */
.sl-toolbar {
  padding: 8px 8px 4px;
  flex-shrink: 0;
}
.sl-search {
  display: flex;
  align-items: center;
  gap: 6px;
  background: var(--bg-input);
  border: 1px solid var(--border);
  border-radius: 6px;
  padding: 4px 8px;
}
.sl-search:focus-within {
  border-color: var(--accent);
}
.sl-search-icon {
  color: var(--text-muted);
  font-size: 14px;
}
.sl-search-input {
  flex: 1;
  min-width: 0;
  background: none;
  border: none;
  outline: none;
  color: var(--text-primary);
  font-size: 12px;
}
.sl-search-clear {
  background: none;
  border: none;
  color: var(--text-muted);
  font-size: 14px;
  line-height: 1;
  padding: 0 2px;
  cursor: pointer;
}
.sl-search-clear:hover {
  color: var(--text-primary);
}

/* 操作区：绝对定位于右上角；仅悬停此区域（⋯ 与菜单）才展开下拉菜单 */
.sl-actions {
  position: absolute;
  top: 6px;
  right: 6px;
  z-index: 40;
  display: flex;
  flex-direction: column;
  align-items: flex-end;
}
.sl-more-btn {
  width: 22px;
  height: 22px;
  border: none;
  background: none;
  color: var(--text-muted);
  font-size: 16px;
  line-height: 1;
  border-radius: 4px;
  cursor: pointer;
  opacity: 0;
  transition: opacity 0.15s, background 0.15s, color 0.15s;
}
.sl-item:hover .sl-more-btn {
  opacity: 1;
}
.sl-more-btn:hover,
.sl-more-btn.is-open {
  background: var(--bg-secondary);
  color: var(--text-primary);
}

/* 下拉操作菜单 */
.sl-menu {
  margin-top: 4px;
  min-width: 132px;
  background: var(--bg-card);
  border: 1px solid var(--border);
  border-radius: 8px;
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.25);
  padding: 4px;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.sl-menu-item {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  border: none;
  background: none;
  color: var(--text-primary);
  font-size: 13px;
  padding: 6px 8px;
  border-radius: 5px;
  cursor: pointer;
  text-align: left;
}
.sl-menu-item:hover {
  background: var(--bg-input);
}
.sl-menu-item .el-icon {
  font-size: 14px;
}
.sl-menu-danger {
  color: var(--danger);
}
.sl-menu-danger:hover {
  background: rgba(243, 139, 168, 0.12);
}
.sl-menu-confirm {
  padding: 6px 8px;
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.sl-menu-confirm-text {
  font-size: 12px;
  color: var(--text-secondary);
}
.sl-menu-confirm-actions {
  display: flex;
  gap: 6px;
  justify-content: flex-end;
}
.sl-menu-confirm-yes,
.sl-menu-confirm-no {
  border: 1px solid var(--border);
  background: var(--bg-input);
  border-radius: 4px;
  font-size: 12px;
  padding: 3px 10px;
  cursor: pointer;
}
.sl-menu-confirm-yes {
  color: #fff;
  background: var(--danger);
  border-color: var(--danger);
}
.sl-menu-confirm-no:hover {
  background: var(--bg-secondary);
}

/* 菜单展开时遮挡其余区域，点击关闭 */
.sl-menu-backdrop {
  position: fixed;
  inset: 0;
  z-index: 20;
}

.sl-empty {
  padding: 24px 12px;
  text-align: center;
  font-size: 13px;
  color: var(--text-muted);
}
</style>
