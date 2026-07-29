<template>
  <section class="stab-body">
    <h4 class="stab-title">用户记忆</h4>
    <p class="stab-desc">让 Agent 记住你常用的偏好、约定与个人信息，下次直接复用。</p>

    <MemoryPanel />
  </section>
</template>

<script setup lang="ts">
import MemoryPanel from "./MemoryPanel.vue";
</script>

<style scoped>
.stab-body { display: flex; flex-direction: column; gap: 14px; }
.stab-title { font-size: 16px; font-weight: 600; margin: 0; }
.stab-desc { font-size: 13px; color: var(--text-muted); margin: 0; line-height: 1.6; }
</style>
