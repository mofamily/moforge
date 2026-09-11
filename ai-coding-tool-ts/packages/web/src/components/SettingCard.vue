<template>
  <section class="setting-card">
    <header v-if="title || desc || $slots.header" class="sc-header">
      <slot name="header">
        <h4 v-if="title" class="sc-title">{{ title }}</h4>
        <p v-if="desc" class="sc-desc">{{ desc }}</p>
      </slot>
    </header>
    <div class="sc-body">
      <slot />
    </div>
  </section>
</template>

<script setup lang="ts">
/**
 * SettingCard —— 设置页通用卡片容器
 * 参考 WorkBuddy / 现代 macOS 设置：圆角卡片、顶部标题区、内容区分行。
 */
defineProps<{ title?: string; desc?: string }>();
</script>

<style scoped>
.setting-card {
  background: var(--bg-card, var(--bg-secondary));
  border: 1px solid var(--border);
  border-radius: 12px;
  overflow: hidden;
  box-shadow: var(--shadow-card, 0 2px 12px rgba(0, 0, 0, 0.06));
}
.sc-header {
  padding: 16px 20px;
  border-bottom: 1px solid var(--border);
}
.sc-title {
  font-size: 15px;
  font-weight: 600;
  margin: 0;
  color: var(--text-primary);
  letter-spacing: -0.2px;
}
.sc-desc {
  font-size: 12px;
  color: var(--text-muted);
  margin: 4px 0 0;
  line-height: 1.5;
}
.sc-body {
  display: flex;
  flex-direction: column;
}
</style>
