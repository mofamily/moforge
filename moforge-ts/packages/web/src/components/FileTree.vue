<template>
  <div class="file-tree">
    <div class="ft-header">
      <span class="ft-title">项目文件</span>
    </div>
    <div v-if="sessionStore.switchError" class="ft-error">
      {{ sessionStore.switchError }}
    </div>
    <!-- 路径行已移除：完整路径由输入框 workspace-path 展示；刷新入口移至侧栏「项目文件」标题栏 -->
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

// 刷新入口已移至侧栏 SidebarV3（直接调用 projectStore.loadFileTree）；本组件只负责展示。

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

/* 路径行与刷新按钮已移除：刷新入口移至侧栏「项目文件」标题栏 */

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
