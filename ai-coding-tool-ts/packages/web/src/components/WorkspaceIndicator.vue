<template>
  <button
    class="workspace-indicator"
    :class="{ readonly: !clickable }"
    :title="path || '选择工作目录'"
    @click="clickable ? $emit('click') : undefined"
  >
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
      <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/>
    </svg>
    <span class="workspace-label">{{ path || "选择工作目录" }}</span>
  </button>
</template>

<script setup lang="ts">
/**
 * 工作区指示器 — 聊天输入框旁的当前项目路径按钮。
 *
 * props：
 *   - path?: string 当前项目路径（缺省显示提示文案）
 *   - clickable?: boolean 是否可点击触发选择工作区（默认 true）
 * emits：click 用户点击时触发（仅在 clickable 为 true 时）。
 */
withDefaults(defineProps<{ path?: string; clickable?: boolean }>(), {
  path: "",
  clickable: true,
});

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

.workspace-indicator.readonly {
  cursor: default;
  background: transparent;
  border-color: transparent;
  color: var(--text-secondary);
}

.workspace-indicator.readonly:hover {
  border-color: transparent;
  color: var(--text-secondary);
}

.workspace-label {
  max-width: 120px;
  overflow: hidden;
  text-overflow: ellipsis;
}
</style>
