<template>
  <div class="segment-switcher">
    <button
      v-for="tab in tabs"
      :key="tab.id"
      :class="{ active: modelValue === tab.id }"
      @click="$emit('update:modelValue', tab.id)"
    >
      {{ tab.label }}
    </button>
  </div>
</template>

<script setup lang="ts">
/** 单个分段选项卡 */
interface Tab {
  id: string;
  label: string;
}

/**
 * 分段切换器 — 一组等宽按钮实现的单选切换，使用 v-model:modelValue 双向绑定。
 *
 * props：
 * - modelValue: string 当前选中 tab id。
 * - tabs: Tab[] 选项卡列表。
 * emits：
 * - update:modelValue 切换选中（携带 tab id）。
 */
defineProps<{
  modelValue: string;
  tabs: Tab[];
}>();

defineEmits<{ "update:modelValue": [value: string] }>();
</script>

<style scoped>
.segment-switcher {
  display: flex;
  gap: 3px;
  padding: 3px;
  margin: 8px 12px;
  background: var(--bg-input);
  border-radius: var(--radius);
  flex-shrink: 0;
}

.segment-switcher button {
  flex: 1;
  padding: 5px 0;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--text-muted);
  font-size: 12px;
  cursor: pointer;
  transition: all 0.15s;
}

.segment-switcher button.active {
  background: var(--bg-card);
  color: var(--text-primary);
  font-weight: 600;
}

.segment-switcher button:hover:not(.active) {
  color: var(--text-secondary);
}
</style>
