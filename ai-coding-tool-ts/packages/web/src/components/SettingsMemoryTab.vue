<template>
  <div class="memory-tab">
    <SettingCard title="用户记忆" desc="让 Agent 记住你常用的偏好、约定与个人信息，下次直接复用">
      <div class="memory-body">
        <MemoryPanel />
      </div>
    </SettingCard>
  </div>
</template>

<script setup lang="ts">
import MemoryPanel from "./MemoryPanel.vue";
import SettingCard from "./SettingCard.vue";
</script>

<style scoped>
.memory-tab { display: flex; flex-direction: column; gap: 20px; }
.memory-body {
  padding: 16px 20px;
}
/* MemoryPanel 内部元素在卡片内统一边距 */
.memory-body :deep(.mp-root) {
  margin: 0;
}
</style>
