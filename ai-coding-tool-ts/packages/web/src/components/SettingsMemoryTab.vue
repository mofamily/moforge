<template>
  <div class="memory-tab">
    <SettingCard title="用户记忆" desc="让 Agent 记住你常用的偏好、约定与个人信息，下次直接复用">
      <div class="memory-body">
        <MemoryPanel />
      </div>
    </SettingCard>
    <SettingCard title="向量库（zvec RAG）" desc="查看语义检索后建立的向量集合与文档，可手动触发代码库索引">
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
