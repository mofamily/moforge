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
 * 参考 墨坊 / 现代 macOS 设置：圆角卡片、顶部标题区、内容区分行。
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
/* 卡片内容区统一内边距：此前为 0，导致不使用 SettingRow 的自定义块
   （单选列表 / 命令表 / 说明文字等）贴着卡片边缘，观感破碎。 */
.sc-body {
  display: flex;
  flex-direction: column;
  padding: 12px 20px 18px;
}
/* SettingRow 自带 14px 20px 内边距；卡片 body 已提供水平 20px 留白，
   这里让行「反向撑满」到卡片边缘，避免双倍留白：
   - 行内文字仍落在 20px 处，与卡片标题左对齐；
   - 行分隔线 / hover 高亮保持通栏（与改动前一致）。 */
.sc-body :deep(.setting-row) {
  margin-left: -20px;
  margin-right: -20px;
}
</style>
