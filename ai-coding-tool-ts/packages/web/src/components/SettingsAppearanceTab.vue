<template>
  <section class="stab-body">
    <h4 class="stab-title">外观</h4>
    <p class="stab-desc">主题与字体大小，影响所有页面的视觉风格。</p>

    <div class="stab-field">
      <label>主题</label>
      <div class="stab-theme-row">
        <button
          v-for="opt in themeOptions"
          :key="opt.value"
          class="stab-theme-btn"
          :class="{ active: settingsStore.settings.theme === opt.value }"
          @click="handleThemeChange(opt.value)"
        >
          <span class="stab-theme-icon">{{ opt.icon }}</span>
          <span>{{ opt.label }}</span>
        </button>
      </div>
    </div>

    <div class="stab-field">
      <label>字体大小：{{ settingsStore.settings.fontSize }}px</label>
      <input
        type="range"
        :value="settingsStore.settings.fontSize"
        @input="(e) => handleFontSizeChange((e.target as HTMLInputElement).value)"
        min="12"
        max="20"
        step="1"
      />
      <div class="stab-range-labels">
        <span>小</span><span>默认</span><span>大</span>
      </div>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed } from "vue";
import { useSettingsStore } from "../stores/settings";

const settingsStore = useSettingsStore();

const themeOptions = [
  { value: 'light', icon: '☀', label: '浅色' },
  { value: 'dark',  icon: '☾', label: '深色' },
] as const;

function handleThemeChange(theme: 'light' | 'dark') {
  settingsStore.settings.theme = theme;
  settingsStore.applyTheme();
}

function handleFontSizeChange(v: string) {
  settingsStore.updateSettings({ fontSize: parseInt(v) || 14 });
}
</script>

<style scoped>
.stab-body { display: flex; flex-direction: column; gap: 18px; }
.stab-title { font-size: 16px; font-weight: 600; margin: 0; }
.stab-desc { font-size: 13px; color: var(--text-muted); margin: 0; line-height: 1.6; }
.stab-field { display: flex; flex-direction: column; gap: 8px; }
.stab-field label { font-size: 13px; color: var(--text-secondary); font-weight: 500; }
.stab-theme-row { display: flex; gap: 10px; }
.stab-theme-btn {
  flex: 1;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  padding: 10px 14px;
  border: 1px solid var(--border);
  border-radius: var(--radius);
  background: var(--bg-input);
  color: var(--text-primary);
  cursor: pointer;
  font-size: 14px;
}
.stab-theme-btn:hover { border-color: var(--accent); }
.stab-theme-btn.active { border-color: var(--accent); background: rgba(64, 158, 255, 0.08); }
.stab-theme-icon { font-size: 16px; }
.stab-field input[type="range"] { width: 100%; accent-color: var(--accent); }
.stab-range-labels {
  display: flex;
  justify-content: space-between;
  font-size: 11px;
  color: var(--text-muted);
}
</style>
