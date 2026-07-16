<template>
  <aside
    class="sidebar-v3"
    :style="{ width: collapsed ? '0px' : width + 'px', minWidth: collapsed ? '0' : '200px' }"
  >
    <div v-show="!collapsed" class="sidebar-inner">
      <div class="sidebar-brand">
        <div class="brand">
          <svg width="20" height="20" viewBox="0 0 64 64" fill="none">
            <circle cx="32" cy="32" r="28" fill="var(--bg-input)" />
            <rect x="16" y="20" width="32" height="28" rx="5" fill="var(--accent)" />
            <circle cx="44" cy="28" r="5" fill="#16161e" />
            <circle cx="44" cy="39" r="5" fill="#16161e" />
          </svg>
          <span class="brand-name">WorkBuddy</span>
          <span class="brand-badge">V3</span>
        </div>
        <el-button class="new-task-btn" size="small" type="primary" @click="$emit('newTask')">
          <el-icon><Plus /></el-icon> 新任务
        </el-button>
      </div>

      <el-tabs v-model="activeTab" class="sb-tabs">
        <el-tab-pane label="任务" name="tasks" />
        <el-tab-pane label="会话" name="sessions" />
      </el-tabs>

      <div class="sb-body">
        <template v-if="activeTab === 'tasks'">
          <TaskSearch
            :query="query"
            :status="status"
            @update:query="(v: string) => query = v"
            @update:status="(v: StatusFilter) => status = v"
          />
          <div class="sb-tasklist">
            <TaskList
              :task-groups="filteredGroups"
              :selected-task-id="selectedTaskId"
              @new-task="$emit('newTask')"
              @select-task="$emit('selectTask', $event)"
              @context-menu="(id: string, e: MouseEvent) => $emit('contextMenu', id, e)"
            />
          </div>
        </template>
        <template v-else>
          <SessionList />
        </template>
      </div>

      <div class="sb-files">
        <div class="section-label">项目文件</div>
        <FileTree />
      </div>
    </div>
  </aside>
</template>

<script setup lang="ts">
import { ref, computed } from "vue";
import { Plus } from "@element-plus/icons-vue";
import TaskList from "./TaskList.vue";
import SessionList from "./SessionList.vue";
import FileTree from "./FileTree.vue";
import TaskSearch, { type StatusFilter } from "./TaskSearch.vue";
import type { TaskEntry } from "./TaskItem.vue";

/**
 * SidebarV3 —— V3 左侧侧边栏（结合 V1 会话 + V2 任务的终态形态）。
 * 顶部品牌区 + 新建任务；中部以 Tab 在「任务 / 会话」间切换（修复 V2 会话不可见问题），
 * 任务页内置搜索/过滤（TaskSearch）；下固定为工作区文件树（FileTree）。
 *
 * props：width / collapsed / taskGroups / selectedTaskId。
 * emits：newTask / selectTask / renameTask / pinTask / groupTask / exportTask / archiveTask / contextMenu / pickWorkspace。
 */
interface TaskGroup { key: string; label: string; items: TaskEntry[]; }

const props = defineProps<{
  width: number;
  collapsed: boolean;
  taskGroups: TaskGroup[];
  selectedTaskId?: string;
}>();

const emit = defineEmits<{
  newTask: [];
  selectTask: [id: string];
  renameTask: [id: string];
  pinTask: [id: string];
  groupTask: [id: string, groupId?: string];
  exportTask: [id: string];
  archiveTask: [id: string];
  contextMenu: [id: string, event: MouseEvent];
  pickWorkspace: [];
}>();

const activeTab = ref<"tasks" | "sessions">("tasks");
const query = ref("");
const status = ref<StatusFilter>("all");

/** 依据搜索词与状态过滤分组后的任务列表 */
const filteredGroups = computed<TaskGroup[]>(() => {
  const q = query.value.trim().toLowerCase();
  return props.taskGroups
    .map((g) => {
      const items = g.items.filter((t) => {
        if (status.value === "pinned" && !t.pinned) return false;
        if (status.value === "completed" && t.status !== "completed") return false;
        if (status.value === "active" && t.status !== "active") return false;
        if (q && !t.name.toLowerCase().includes(q)) return false;
        return true;
      });
      return { ...g, items };
    })
    .filter((g) => g.items.length > 0);
});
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
.sb-tabs {
  flex-shrink: 0;
  padding: 0 8px;
}
.sb-tabs :deep(.el-tabs__header) {
  margin: 0;
}
.sb-tabs :deep(.el-tabs__nav-wrap::after) {
  background: var(--border);
}
.sb-body {
  flex: 1;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  min-height: 0;
}
.sb-tasklist {
  flex: 1;
  overflow: auto;
  min-height: 0;
}
.sb-files {
  border-top: 1px solid var(--border);
  display: flex;
  flex-direction: column;
  height: 38%;
  min-height: 140px;
  overflow: hidden;
  flex-shrink: 0;
}
.sb-files :deep(.file-tree) {
  flex: 1;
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
