<template>
  <div class="memory-tab">
    <SettingCard title="记忆中心" desc="一眼看清 Agent 记住了什么：偏好摘要、全局 / 项目 / 会话分层与召回链路">
      <div class="memory-body">
        <MemoryPanel />
      </div>
    </SettingCard>
    <SettingCard title="向量库（zvec RAG）" desc="同一套向量库同时存放全局记忆、会话轮次、任务步骤与代码索引；集合按用途分类标注，可手动触发代码库索引">
      <RagViewer />
    </SettingCard>
  </div>
</template>

<script setup lang="ts">
import MemoryPanel from "./MemoryPanel.vue";
import SettingCard from "./SettingCard.vue";
import RagViewer from "./RagViewer.vue";
</script>

<style scoped>
.memory-tab { display: flex; flex-direction: column; gap: 20px; }
/* SettingCard 的 .sc-body 已统一提供内边距，这里不再重复，避免双倍留白 */
.memory-body {
  padding: 0;
}
/* MemoryPanel 内部元素在卡片内统一边距 */
.memory-body :deep(.mp-root) {
  margin: 0;
}
</style>
