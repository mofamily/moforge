<template>
  <button
    type="button"
    class="toggle-switch"
    :class="{ active: modelValue }"
    :aria-checked="modelValue"
    role="switch"
    @click="toggle"
  >
    <span class="ts-thumb" />
  </button>
</template>

<script setup lang="ts">
/**
 * ToggleSwitch —— iOS / WorkBuddy 风格开关
 * 纯 CSS 实现，无外部依赖，支持 v-model。
 */
const props = defineProps<{ modelValue: boolean }>();
const emit = defineEmits<{ "update:modelValue": [boolean] }>();

function toggle() {
  emit("update:modelValue", !props.modelValue);
}
</script>

<style scoped>
.toggle-switch {
  width: 42px;
  height: 24px;
  border-radius: 12px;
  background: var(--text-muted);
  border: none;
  padding: 2px;
  cursor: pointer;
  transition: background 0.2s ease;
  position: relative;
  outline: none;
  -webkit-tap-highlight-color: transparent;
}
.toggle-switch:focus-visible {
  box-shadow: 0 0 0 2px var(--bg-primary), 0 0 0 4px var(--accent);
}
.toggle-switch.active {
  background: var(--accent);
}
.ts-thumb {
  display: block;
  width: 20px;
  height: 20px;
  border-radius: 50%;
  background: #ffffff;
  box-shadow: 0 1px 3px rgba(0, 0, 0, 0.18);
  transition: transform 0.2s ease;
}
.toggle-switch.active .ts-thumb {
  transform: translateX(18px);
}
</style>
