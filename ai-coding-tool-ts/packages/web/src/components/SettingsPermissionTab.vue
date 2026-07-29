<template>
  <section class="stab-body">
    <h4 class="stab-title">权限预设</h4>
    <p class="stab-desc">选一个档位，决定 Agent 自动执行多少、需要你确认多少。</p>

    <div class="stab-radios">
      <label
        v-for="opt in presetOptions"
        :key="opt.value"
        class="stab-radio"
        :class="{ active: permissionPreset === opt.value }"
      >
        <input
          type="radio"
          :value="opt.value"
          v-model="permissionPreset"
          @change="handlePresetChange"
        />
        <div>
          <div class="stab-radio-name">{{ opt.name }}</div>
          <div class="stab-radio-desc">{{ opt.desc }}</div>
        </div>
      </label>
    </div>

    <div class="stab-current">
      当前档位：<strong>{{ currentPresetName }}</strong>
      <span class="stab-current-hint">{{ currentPresetHint }}</span>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, ref } from "vue";
import { useSettingsStore } from "../stores/settings";

const settingsStore = useSettingsStore();

const permissionPreset = ref<'autonomous' | 'balanced' | 'cautious' | 'strict'>(
  settingsStore.settings.permissionPreset || 'balanced'
);

const presetOptions = [
  { value: 'autonomous', name: '完全授权（激进）', desc: '仅硬底线（rm -rf / / SSH / push main）会中断，其余自动执行。' },
  { value: 'balanced', name: '常用授权（默认）', desc: '读写/搜索/创建自动；删除/推送/重启需确认。' },
  { value: 'cautious', name: '保守模式', desc: '所有中危写操作 + 危险操作都需手动确认。' },
  { value: 'strict', name: '全部确认（最严）', desc: '每个工具调用都需要你手动确认。' },
] as const;

const currentPresetName = computed(() =>
  presetOptions.find((o) => o.value === permissionPreset.value)?.name || permissionPreset.value
);
const currentPresetHint = computed(() => {
  switch (permissionPreset.value) {
    case 'autonomous': return '高自动化，高风险。适合熟悉 Agent 行为的用户。';
    case 'balanced': return '推荐。日常编码体验好，关键危险操作有护栏。';
    case 'cautious': return '低自动化，频繁打断。适合你不熟悉的代码库。';
    case 'strict': return '极低自动化，每个工具都要拍板。适合敏感操作场景。';
    default: return '';
  }
});

function handlePresetChange() {
  settingsStore.settings.permissionPreset = permissionPreset.value;
  switch (permissionPreset.value) {
    case 'autonomous':
      settingsStore.settings.execution.autoConfirmSafe = true;
      settingsStore.settings.execution.autoConfirmDestructive = true;
      settingsStore.settings.execution.complexityThreshold = 10;
      break;
    case 'balanced':
      settingsStore.settings.execution.autoConfirmSafe = true;
      settingsStore.settings.execution.autoConfirmDestructive = false;
      settingsStore.settings.execution.complexityThreshold = 5;
      break;
    case 'cautious':
      settingsStore.settings.execution.autoConfirmSafe = false;
      settingsStore.settings.execution.autoConfirmDestructive = false;
      settingsStore.settings.execution.complexityThreshold = 1;
      break;
    case 'strict':
      settingsStore.settings.execution.autoConfirmSafe = false;
      settingsStore.settings.execution.autoConfirmDestructive = false;
      settingsStore.settings.execution.complexityThreshold = 0;
      break;
  }
}
</script>

<style scoped>
.stab-body { display: flex; flex-direction: column; gap: 16px; }
.stab-title { font-size: 16px; font-weight: 600; margin: 0; }
.stab-desc { font-size: 13px; color: var(--text-muted); margin: 0; line-height: 1.6; }
.stab-radios { display: flex; flex-direction: column; gap: 10px; }
.stab-radio {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  padding: 12px 14px;
  border: 1px solid var(--border);
  border-radius: var(--radius);
  cursor: pointer;
  transition: border-color 0.15s;
}
.stab-radio:hover { border-color: var(--accent); }
.stab-radio.active { border-color: var(--accent); background: rgba(64, 158, 255, 0.06); }
.stab-radio input { margin-top: 4px; }
.stab-radio-name { font-size: 14px; font-weight: 600; }
.stab-radio-desc { font-size: 12px; color: var(--text-muted); margin-top: 4px; line-height: 1.5; }
.stab-current {
  padding: 10px 14px;
  background: var(--bg-input);
  border-radius: var(--radius);
  font-size: 13px;
  color: var(--text-secondary);
}
.stab-current-hint { margin-left: 8px; color: var(--text-muted); }
</style>
