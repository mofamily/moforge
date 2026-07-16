<template>
  <div class="task-search">
    <el-input
      :model-value="query"
      size="small"
      placeholder="搜索任务…"
      clearable
      @update:model-value="(v: string) => emit('update:query', v || '')"
    >
      <template #prefix>
        <el-icon><Search /></el-icon>
      </template>
    </el-input>
    <el-radio-group
      :model-value="status"
      size="small"
      @update:model-value="(v: StatusFilter) => emit('update:status', v)"
    >
      <el-radio-button value="all">全部</el-radio-button>
      <el-radio-button value="active">进行中</el-radio-button>
      <el-radio-button value="pinned">置顶</el-radio-button>
      <el-radio-button value="completed">已完成</el-radio-button>
    </el-radio-group>
  </div>
</template>

<script setup lang="ts">
import { Search } from "@element-plus/icons-vue";

/** 状态过滤维度 */
export type StatusFilter = "all" | "active" | "pinned" | "completed";

/**
 * TaskSearch —— V3 任务搜索 / 过滤栏（FR 任务检索）。
 * 通过 v-model:query 与 v-model:status 向上同步过滤条件，由父组件（SidebarV3）
 * 据此过滤分组后的任务列表。
 */
const props = defineProps<{
  query: string;
  status: StatusFilter;
}>();

const emit = defineEmits<{
  "update:query": [value: string];
  "update:status": [value: StatusFilter];
}>();
</script>

<style scoped>
.task-search {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 8px 12px;
}
.task-search :deep(.el-radio-group) {
  display: flex;
}
.task-search :deep(.el-radio-button) {
  flex: 1;
}
.task-search :deep(.el-radio-button__inner) {
  width: 100%;
  padding: 4px 0;
  font-size: 11px;
}
</style>
