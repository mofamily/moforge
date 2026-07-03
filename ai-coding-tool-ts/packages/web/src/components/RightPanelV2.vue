<template>
  <aside class="right-panel-v2" :style="{ width: collapsed ? '0px' : width + 'px', minWidth: collapsed ? '0' : '200px' }">
    <div v-show="!collapsed" class="right-panel-inner">
      <div class="right-tabs">
        <button
          v-for="tab in tabs"
          :key="tab.id"
          class="right-tab"
          :class="{ active: modelValue === tab.id }"
          @click="$emit('update:modelValue', tab.id)"
        >
          {{ tab.label }}
        </button>
      </div>
      <div class="right-content">
        <slot :name="modelValue" />
      </div>
    </div>
  </aside>
</template>

<script setup lang="ts">
interface Tab { id: string; label: string; }

defineProps<{ width: number; collapsed: boolean; tabs: Tab[]; modelValue: string }>();
defineEmits<{ "update:modelValue": [value: string] }>();
</script>

<style scoped>
.right-panel-v2 {
  display: flex;
  flex-direction: column;
  border-left: 1px solid var(--border);
  background: var(--bg-secondary);
  overflow: hidden;
  transition: width 0.05s;
  flex-shrink: 0;
}

.right-panel-inner {
  display: flex;
  flex-direction: column;
  height: 100%;
  overflow: hidden;
  width: 100%;
}

.right-tabs {
  display: flex;
  border-bottom: 1px solid var(--border);
  flex-shrink: 0;
}

.right-tab {
  flex: 1;
  padding: 8px 0;
  font-size: 12px;
  color: var(--text-muted);
  background: none;
  border: none;
  cursor: pointer;
  text-align: center;
  border-bottom: 2px solid transparent;
  transition: color 0.15s, border-color 0.15s;
}

.right-tab.active {
  color: var(--text-primary);
  border-bottom-color: var(--accent);
}

.right-tab:hover {
  color: var(--text-primary);
}

.right-content {
  flex: 1;
  overflow: hidden;
}
</style>
