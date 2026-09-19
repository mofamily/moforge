<template>
  <div class="agent-tab">
    <SettingCard title="Agent 配置" desc="控制对话轮数与工具调用超时，影响 Agent 单轮循环的行为">
      <SettingRow title="最大对话轮数" desc="Agent 单次任务最多调用模型 {n} 轮，到达上限将强制结束并保留已完成步骤">
        <input
          type="number"
          class="modern-input"
          :value="settingsStore.settings.maxTurns"
          @input="(e) => handleMaxTurnsChange((e.target as HTMLInputElement).value)"
          min="5"
          max="100"
        />
      </SettingRow>

      <SettingRow title="工具超时（秒）" desc="单个工具调用最长等待 {n}s，超时将中断并允许你重试或回滚">
        <input
          type="number"
          class="modern-input"
          :value="settingsStore.settings.toolTimeout"
          @input="(e) => handleToolTimeoutChange((e.target as HTMLInputElement).value)"
          min="30"
          max="600"
        />
      </SettingRow>

      <SettingRow title="上下文窗口（token）" desc="上下文预算上限，超出 85% 自动裁剪历史、超出 90% 压缩为摘要；值越大保留的对话越长、消耗越高">
        <input
          type="number"
          class="modern-input"
          :value="settingsStore.settings.maxContextTokens"
          @input="(e) => handleMaxContextTokensChange((e.target as HTMLInputElement).value)"
          min="2048"
          max="128000"
          step="1024"
        />
      </SettingRow>
    </SettingCard>
  </div>
</template>

<script setup lang="ts">
import { useSettingsStore } from "../stores/settings";
import SettingCard from "./SettingCard.vue";
import SettingRow from "./SettingRow.vue";

const settingsStore = useSettingsStore();

function handleMaxTurnsChange(v: string) {
  settingsStore.updateSettings({ maxTurns: parseInt(v) || 30 });
}
function handleToolTimeoutChange(v: string) {
  settingsStore.updateSettings({ toolTimeout: parseInt(v) || 120 });
}
function handleMaxContextTokensChange(v: string) {
  const n = parseInt(v);
  settingsStore.updateSettings({ maxContextTokens: (Number.isFinite(n) && n >= 2048 ? n : 8192) });
}
</script>

<style scoped>
.agent-tab { display: flex; flex-direction: column; gap: 20px; }
.modern-input {
  width: 120px;
  height: 36px;
  padding: 0 12px;
  background: var(--bg-input);
  border: 1px solid var(--border);
  border-radius: 8px;
  color: var(--text-primary);
  font-size: 14px;
  outline: none;
  transition: border-color 0.15s, box-shadow 0.15s;
}
.modern-input:focus {
  border-color: var(--accent);
  box-shadow: 0 0 0 2px rgba(var(--accent-rgb), 0.15);
}
</style>
