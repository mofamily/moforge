<template>
  <div class="file-tree">
    <div class="ft-header">
      <span class="ft-title">项目文件</span>
    </div>
    <div v-if="sessionStore.switchError" class="ft-error">
      {{ sessionStore.switchError }}
    </div>
    <!-- 路径只读展示：目录由任务创建时选定，不在此编辑；右侧保留刷新按钮 -->
    <div class="ft-workspace" v-if="projectStore.rootPath">
      <span class="ft-ws-path" :title="projectStore.rootPath">{{ projectStore.rootPath }}</span>
      <button class="ft-ws-refresh" @click="refreshFiles" title="刷新文件列表">↻</button>
    </div>
    <div class="ft-list">
      <!-- 空态：初始化阶段不要求选目录 —— 项目目录由「会话」绑定（选中会话即直接展示对应目录与文件），
           或在「新任务」时选定；此处只做引导提示，不放"选择目录"入口。 -->
      <div v-if="!sessionStore.activeSessionId" class="ft-empty">
        <div class="ft-empty-icon">🗂️</div>
        <p class="ft-empty-strong">尚未选择会话</p>
        <p class="ft-empty-tip">在左侧「会话」中选择一个会话，这里会直接展示它绑定的项目目录与文件。</p>
      </div>
      <div v-else-if="!projectStore.rootPath" class="ft-empty">
        <div class="ft-empty-icon">📁</div>
        <p class="ft-empty-strong">该会话尚未绑定项目目录</p>
        <p class="ft-empty-tip">创建「新任务」并选择工作目录后，这里会展示对应的项目文件。</p>
      </div>
      <div v-else-if="projectStore.files.length === 0" class="ft-empty">
        <p>当前展示为空</p>
        <p class="ft-empty-tip">文件树会隐藏 .git、node_modules、tmp 等目录，且只展示有限层级。请先确认当前目录路径是否正确。</p>
      </div>
      <FileTreeNode
        v-for="file in projectStore.fileTree"
        :key="file.path"
        :file="file"
        :depth="0"
      />
    </div>
  </div>
</template>

<script setup lang="ts">
import { onMounted } from "vue";
import { useProjectStore } from "../stores/project";
import { useSessionStore } from "../stores/session";
import FileTreeNode from "./FileTreeNode.vue";

/**
 * FileTree —— 工作空间文件树组件（侧边栏用）。
 * 职责：只读展示当前会话所绑定工作目录的文件树（递归渲染 FileTreeNode），并在路径行提供刷新入口。
 * 目录由「会话」绑定（选中会话即展示）或「新任务」时选定，此处不再提供路径编辑/选择入口。
 *
 * 注：`request-picker` emit 保留声明（SidebarV3/AppV3 仍有绑定），当前空态不再触发，留作后续扩展。
 */

// 仅声明事件类型（供父级 @request-picker 绑定识别），当前空态不再触发，留作后续扩展。
defineEmits<{ 'request-picker': [] }>();

const projectStore = useProjectStore();
const sessionStore = useSessionStore();

/** 重新拉取文件树（不改工作目录）。 */
function refreshFiles() {
  projectStore.loadFileTree();
}

onMounted(async () => {
  const sid = sessionStore.activeSessionId;
  // 加载当前会话的项目信息：有绑定目录就展示文件树，否则保持空态提示（不自动弹选择器）。
  await projectStore.loadProjectInfo(sid || undefined);
  if (projectStore.rootPath) {
    await projectStore.loadFileTree();
  }
});
</script>

<style scoped>
.file-tree {
  flex: 1;
  overflow: hidden;
  display: flex;
  flex-direction: column;
  border-bottom: 1px solid var(--border);
}

.ft-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 10px 16px;
}

.ft-title {
  font-size: 12px;
  font-weight: 600;
  color: var(--text-muted);
  text-transform: uppercase;
  letter-spacing: 0.5px;
}

.ft-refresh {
  background: none;
  border: 1px solid var(--border);
  color: var(--text-muted);
  font-size: 11px;
  width: 22px;
  height: 22px;
  border-radius: 4px;
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
}

.ft-refresh:hover {
  background: var(--bg-input);
  color: var(--text-primary);
}

.ft-workspace {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 0 12px 8px;
}

/* 只读路径展示：单行省略，鼠标悬停由 title 显示完整路径 */
.ft-ws-path {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  padding: 6px 10px;
  background: var(--bg-input);
  border: 1px solid var(--border);
  border-radius: var(--radius);
  color: var(--text-primary);
  font-size: 12px;
  font-family: var(--font-sans);
}

.ft-ws-refresh {
  background: none;
  border: 1px solid var(--border);
  color: var(--text-muted);
  font-size: 14px;
  width: 28px;
  height: 28px;
  border-radius: var(--radius);
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.ft-ws-refresh:hover {
  background: var(--bg-input);
  color: var(--text-primary);
}

.ft-list {
  flex: 1;
  overflow-y: auto;
  padding: 0 8px;
}

.ft-empty {
  padding: 32px 20px;
  text-align: center;
  color: var(--text-muted);
}

.ft-empty-icon {
  font-size: 26px;
  line-height: 1;
  margin-bottom: 10px;
  opacity: 0.85;
}

.ft-empty-strong {
  font-size: 13px;
  font-weight: 600;
  color: var(--text-secondary);
  margin: 0;
}

.ft-empty-tip {
  margin-top: 8px;
  font-size: 12px;
  line-height: 1.5;
}

.ft-default-btn {

  background: var(--bg-input);
  color: var(--text-primary);
  border: 1px solid var(--border);
  padding: 6px 16px;
  border-radius: var(--radius);
  font-size: 13px;
  cursor: pointer;
}

.ft-default-btn:hover {
  background: var(--bg-secondary);
  border-color: var(--accent);
}
</style>
