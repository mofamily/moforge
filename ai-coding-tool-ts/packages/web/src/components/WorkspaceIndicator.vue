<template>
  <button class="workspace-indicator" :title="path || '选择工作目录'" @click="$emit('click')">
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
      <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/>
    </svg>
    <span class="workspace-label">{{ path || "选择工作目录" }}</span>
  </button>
</template>

<script setup lang="ts">
defineProps<{ path?: string }>();
defineEmits<{ click: [] }>();
</script>

<style scoped>
.workspace-indicator {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 5px 10px;
  border: 1px solid var(--border);
  border-radius: var(--radius);
  background: var(--bg-input);
  color: var(--text-muted);
  font-size: 12px;
  cursor: pointer;
  transition: border-color 0.15s, color 0.15s;
  white-space: nowrap;
}

.workspace-indicator:hover {
  border-color: var(--text-muted);
  color: var(--text-secondary);
}

.workspace-label {
  max-width: 120px;
  overflow: hidden;
  text-overflow: ellipsis;
}
</style>
