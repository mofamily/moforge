<template>
  <div class="session-list">
    <div class="sl-items">
      <div
        v-for="session in sessionStore.sessions"
        :key="session.id"
        class="sl-item"
        :class="sessionClass(session.id)"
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
            <!-- 当前激活会话的任务执行进度（与右侧任务拆分同步），如 5/10 -->
            <div
              v-if="session.id === sessionStore.activeSessionId && hasActivePlan"
              class="sl-progress-chip"
              :class="{ 'is-failed': taskState === 'failed', 'is-paused': taskState === 'paused' }"
            >
              {{ taskDoneCount }}/{{ taskTotal }}
            </div>
          </div>
          <!-- 两层目录展示（§2.5）：层1 = projectPath（agent 绑定目录）；层2 = workspaceDir（任务隔离子目录） -->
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
        </div>
        <button
          class="sl-delete-btn"
          @click.stop="deleteSession(session.id)"
          title="删除会话"
        >
          X
        </button>
      </div>
      <div v-if="sessionStore.sessions.length === 0" class="sl-empty">
        暂无会话
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, nextTick } from "vue";
import { useSessionStore } from "../stores/session";
import { useTaskStore } from "../stores/task";
import type { SessionInfo } from "../api/session";

/**
 * 会话列表 — 渲染会话侧边栏：列表项点击切换会话、双击重命名、按钮新建/删除。
 *
 * 额外能力：当前激活会话项展示其任务执行进度（done/total，与右侧任务拆分同步），
 * 并依据任务状态给激活项叠加光晕/扫光（执行中）/异常色（失败）/暂停色（暂停）效果。
 *
 * 无 props；通过 useSessionStore / useTaskStore 访问 Store，避免 composable 代理导致响应式丢失。
 * emits 无（交互直接驱动 store）。
 */
const sessionStore = useSessionStore();
const taskStore = useTaskStore();

/**
 * 任务进度与状态（仅对「当前激活会话」有效，因为 taskStore 只持有激活会话的计划）。
 * - hasActivePlan：存在 plan 且有步骤
 * - taskDoneCount / taskTotal：已完成(含失败/跳过)步数 / 总步数
 * - taskState：idle | running | failed | paused，用于光晕配色
 */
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
const taskDoneCount = computed(
  () => taskStore.steps.filter((s) => ["completed", "failed", "skipped"].includes(s.status)).length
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

const renamingId = ref<string | null>(null);
const renameText = ref("");
const renameInput = ref<HTMLInputElement | null>(null);

async function switchSession(id: string) {
  // 不再对已激活会话早退：点击当前会话也重新加载消息/任务/文件树，确保会话记录正常展示
  await sessionStore.switchSession(id);
}

function deleteSession(id: string) {
  sessionStore.deleteSession(id);
}

// 进入重命名态：记录 id 与初始名，下一帧聚焦并全选输入框
function startRename(session: SessionInfo) {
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

.sl-delete-btn {
  background: none;
  border: none;
  color: var(--text-muted);
  font-size: 12px;
  cursor: pointer;
  padding: 4px;
  border-radius: 4px;
  opacity: 0;
  transition: opacity 0.15s;
}

.sl-item:hover .sl-delete-btn {
  opacity: 1;
}

.sl-delete-btn:hover {
  color: var(--danger);
  background: rgba(243, 139, 168, 0.1);
}

.sl-empty {
  padding: 24px 12px;
  text-align: center;
  font-size: 13px;
  color: var(--text-muted);
}
</style>
