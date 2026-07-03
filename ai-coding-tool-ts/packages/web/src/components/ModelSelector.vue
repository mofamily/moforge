<template>
  <div class="model-selector">
    <select :value="modelId" class="model-select" @change="onChange">
      <option v-for="m in models" :key="m.id" :value="m.id">
        {{ m.name }}
      </option>
    </select>
    <svg class="chevron" width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round"><polyline points="6 9 12 15 18 9"/></svg>
  </div>
</template>

<script setup lang="ts">
interface ModelOption {
  id: string;
  name: string;
}

const props = defineProps<{
  modelId: string;
  models: ModelOption[];
}>();

const emit = defineEmits<{ select: [value: string] }>();

function onChange(e: Event) {
  emit("select", (e.target as HTMLSelectElement).value);
}
</script>

<style scoped>
.model-selector {
  position: relative;
  display: inline-flex;
  align-items: center;
}

.model-select {
  appearance: none;
  background: var(--bg-input);
  color: var(--text-secondary);
  border: 1px solid var(--border);
  border-radius: var(--radius);
  padding: 5px 28px 5px 10px;
  font-size: 12px;
  cursor: pointer;
  outline: none;
  transition: border-color 0.15s;
}

.model-select:hover,
.model-select:focus {
  border-color: var(--text-muted);
}

.chevron {
  position: absolute;
  right: 8px;
  pointer-events: none;
  color: var(--text-muted);
}
</style>
