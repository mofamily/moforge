<template>
  <div class="sidebar-header">
    <div class="brand">
      <svg width="20" height="20" viewBox="0 0 64 64" fill="none">
        <circle cx="32" cy="32" r="28" fill="var(--bg-input)" />
        <rect x="16" y="20" width="32" height="28" rx="5" fill="var(--accent)" />
        <circle cx="44" cy="28" r="5" fill="#181825" />
        <circle cx="44" cy="39" r="5" fill="#181825" />
        <rect x="20" y="26" width="14" height="3" rx="1.5" fill="#181825" opacity="0.3" />
        <rect x="20" y="33" width="8" height="3" rx="1.5" fill="#181825" opacity="0.3" />
      </svg>
      <span class="brand-name">{{ BRAND.name }}</span>
    </div>
    <button class="new-task-btn" @click="$emit('newTask')">
      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>
      新任务
    </button>
  </div>
</template>

<script setup lang="ts">
/**
 * 侧边栏头部 — 展示品牌标识与「新任务」按钮。
 *
 * 无 props。emits：
 * - newTask 用户点击「新任务」按钮时触发。
 */
import { BRAND } from "../config/brand";

defineEmits<{ newTask: [] }>();
</script>

<style scoped>
.sidebar-header {
  padding: 12px 12px 10px;
  border-bottom: 1px solid var(--border);
  display: flex;
  flex-direction: column;
  gap: 10px;
  flex-shrink: 0;
}

.brand {
  display: flex;
  align-items: center;
  gap: 8px;
}

.brand-name {
  font-size: 15px;
  font-weight: 700;
  color: var(--text-primary);
  letter-spacing: -0.3px;
}

.new-task-btn {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  padding: 6px 0;
  border: 1px solid rgba(166, 227, 161, 0.3);
  border-radius: var(--radius);
  background: rgba(166, 227, 161, 0.06);
  color: var(--accent);
  font-size: 12px;
  cursor: pointer;
  transition: background 0.15s, border-color 0.15s;
}

.new-task-btn:hover {
  background: rgba(166, 227, 161, 0.12);
  border-color: rgba(166, 227, 161, 0.5);
}
</style>
