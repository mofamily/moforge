<template>
  <div class="setting-row" :class="{ 'sr-vertical': vertical, 'sr-disabled': disabled }">
    <div class="sr-info">
      <label v-if="title" class="sr-title">{{ title }}</label>
      <p v-if="desc" class="sr-desc">{{ desc }}</p>
    </div>
    <div class="sr-control">
      <slot />
    </div>
  </div>
</template>

<script setup lang="ts">
/**
 * SettingRow —— 设置页单行项
 * 左侧标题+描述，右侧控制区；支持垂直布局（控制区在描述下方，用于宽幅控件）。
 */
defineProps<{
  title?: string;
  desc?: string;
  vertical?: boolean;
  disabled?: boolean;
}>();
</script>

<style scoped>
.setting-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding: 14px 20px;
  min-height: 58px;
  transition: background 0.15s;
}
.setting-row:hover {
  background: rgba(var(--accent-rgb, 59, 110, 245), 0.03);
}
.setting-row + .setting-row {
  border-top: 1px solid var(--border);
}
.sr-vertical {
  flex-direction: column;
  align-items: flex-start;
  gap: 12px;
}
.sr-vertical .sr-control {
  width: 100%;
}
.sr-disabled {
  opacity: 0.55;
  pointer-events: none;
}
.sr-info {
  display: flex;
  flex-direction: column;
  gap: 4px;
  flex: 1;
  min-width: 0;
}
.sr-title {
  font-size: 14px;
  font-weight: 500;
  color: var(--text-primary);
  line-height: 1.4;
}
.sr-desc {
  font-size: 12px;
  color: var(--text-muted);
  line-height: 1.5;
  margin: 0;
}
.sr-control {
  flex-shrink: 0;
  display: flex;
  align-items: center;
  min-width: 120px;
  justify-content: flex-end;
}
</style>
