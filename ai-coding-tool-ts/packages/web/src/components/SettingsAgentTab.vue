<template>
  <section class="stab-body">
    <h4 class="stab-title">Agent 配置</h4>
    <p class="stab-desc">控制对话轮数与工具调用超时，影响 Agent 单轮循环的行为。</p>

    <div class="stab-field">
      <label>最大对话轮数</label>
      <input
        type="number"
        :value="settingsStore.settings.maxTurns"
        @input="(e) => handleMaxTurnsChange((e.target as HTMLInputElement).value)"
        min="5"
        max="100"
      />
      <p class="stab-hint-inline">Agent 单次任务最多调用模型 {n} 轮，到达上限将强制结束并保留已完成步骤。</p>
    </div>

    <div class="stab-field">
      <label>工具超时（秒）</label>
      <input
        type="number"
        :value="settingsStore.settings.toolTimeout"
        @input="(e) => handleToolTimeoutChange((e.target as HTMLInputElement).value)"
        min="30"
        max="600"
      />
      <p class="stab-hint-inline">单个工具调用最长等待 {n}s，超时将中断并允许你重试或回滚。</p>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed } from "vue";
import { useSettingsStore } from "../stores/settings";

const settingsStore = useSettingsStore();

const maxTurns = computed(() => settingsStore.settings.maxTurns);
const toolTimeout = computed(() => settingsStore.settings.toolTimeout);
const n = computed(() => maxTurns.value);

function handleMaxTurnsChange(v: string) {
  settingsStore.updateSettings({ maxTurns: parseInt(v) || 30 });
}
function handleToolTimeoutChange(v: string) {
  settingsStore.updateSettings({ toolTimeout: parseInt(v) || 120 });
}
</script>

<style scoped>
.stab-body { display: flex; flex-direction: column; gap: 18px; }
.stab-title { font-size: 16px; font-weight: 600; margin: 0; }
.stab-desc { font-size: 13px; color: var(--text-muted); margin: 0; line-height: 1.6; }
.stab-field { display: flex; flex-direction: column; gap: 6px; }
.stab-field label { font-size: 13px; color: var(--text-secondary); font-weight: 500; }
.stab-field input {
  padding: 8px 12px;
  background: var(--bg-input);
  border: 1px solid var(--border);
  border-radius: var(--radius);
  color: var(--text-primary);
  font-size: 14px;
  outline: none;
}
.stab-field input:focus { border-color: var(--accent); }
.stab-hint-inline { font-size: 12px; color: var(--text-muted); margin: 0; }
</style>
