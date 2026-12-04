<template>
  <div class="appearance-tab">
    <SettingCard title="外观" desc="界面主题与显示偏好" mode="instant">
      <SettingRow title="主题" desc="选择你喜欢的界面风格，或跟随系统自动切换" vertical>
        <div class="theme-options">
          <button
            v-for="opt in themeOptions"
            :key="opt.value"
            class="theme-option"
            :class="{ active: settingsStore.settings.theme === opt.value }"
            @click="handleThemeChange(opt.value)"
          >
            <span class="theme-icon" :style="{ background: opt.preview }">
              <el-icon :size="18"><component :is="opt.icon" /></el-icon>
            </span>
            <span class="theme-label">{{ opt.label }}</span>
          </button>
        </div>
      </SettingRow>
        <!-- #122：判定源澄清——「跟随系统」读的是浏览器深浅色偏好，而非 Windows 设置本身 -->
        <p class="theme-hint">
          「跟随系统」依据的是<b>浏览器</b>的深浅色偏好。若 Windows 已是夜间模式但页面仍为浅色，
          通常是浏览器外观未跟随设备：Chrome/Edge 请在 设置 → 外观 → 模式 选「设备」，
          360 系浏览器部分版本不跟随系统（可直接选「深色」）。选好后的运行中切换会自动跟随。
        </p>

      <SettingRow title="字号大小" desc="仅影响会话内容的字号">
        <div class="font-size-control">
          <button class="fs-btn" @click="adjustFontSize(-1)" aria-label="减小字号">
            <el-icon><Minus /></el-icon>
          </button>
          <input
            type="number"
            class="font-size-input"
            :value="settingsStore.settings.fontSize"
            min="12"
            max="20"
            step="1"
            @change="(e) => handleFontSizeChange((e.target as HTMLInputElement).value)"
          />
          <span class="font-size-unit">px</span>
          <button class="fs-btn" @click="adjustFontSize(1)" aria-label="增大字号">
            <el-icon><Plus /></el-icon>
          </button>
        </div>
      </SettingRow>
    </SettingCard>
  </div>
</template>

<script setup lang="ts">
import { useSettingsStore } from "../stores/settings";
import SettingCard from "./SettingCard.vue";
import SettingRow from "./SettingRow.vue";
import { Sunny, Moon, Monitor, Plus, Minus } from "@element-plus/icons-vue";

const settingsStore = useSettingsStore();

const themeOptions = [
  {
    value: "light" as const,
    label: "浅色",
    icon: Sunny,
    preview: "linear-gradient(135deg, #ffffff 0%, #eef0f4 100%)",
  },
  {
    value: "dark" as const,
    label: "深色",
    icon: Moon,
    preview: "linear-gradient(135deg, #1f2335 0%, #11111b 100%)",
  },
  {
    value: "system" as const,
    label: "跟随系统",
    icon: Monitor,
    preview: "linear-gradient(135deg, #f1f3f7 0%, #2a2e42 100%)",
  },
];

function handleThemeChange(theme: "dark" | "light" | "system") {
  settingsStore.settings.theme = theme;
  settingsStore.applyTheme();
  settingsStore.saveToServer();
}

function handleFontSizeChange(v: string) {
  const n = Math.min(20, Math.max(12, parseInt(v, 10) || 14));
  settingsStore.updateSettings({ fontSize: n });
  settingsStore.applyFontSize();
  settingsStore.saveToServer();
}

function adjustFontSize(delta: number) {
  const next = Math.min(20, Math.max(12, settingsStore.settings.fontSize + delta));
  handleFontSizeChange(String(next));
}
</script>

<style scoped>
.appearance-tab {
  display: flex;
  flex-direction: column;
  gap: 20px;
}

/* 主题选择卡片 */
.theme-options {
  display: flex;
  gap: 12px;
  flex-wrap: wrap;
  width: 100%;
}
.theme-option {
  flex: 1;
  min-width: 120px;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10px;
  padding: 14px 12px;
  background: var(--bg-input);
  border: 1.5px solid var(--border);
  border-radius: 10px;
  cursor: pointer;
  transition: all 0.2s ease;
  color: var(--text-primary);
}
.theme-option:hover {
  border-color: var(--accent);
  transform: translateY(-1px);
}
.theme-option.active {
  border-color: var(--accent);
  background: rgba(var(--accent-rgb), 0.08);
  box-shadow: 0 0 0 1px var(--accent);
}
.theme-icon {
  width: 52px;
  height: 36px;
  border-radius: 6px;
  display: flex;
  align-items: center;
  justify-content: center;
  color: var(--text-secondary);
  border: 1px solid var(--border);
  box-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.1);
}
.theme-option.active .theme-icon {
  color: var(--accent);
}
.theme-label {
  font-size: 13px;
  font-weight: 500;
}

/* #122：跟随系统判定源说明 */
.theme-hint {
  margin: 0;
  font-size: 12px;
  line-height: 1.6;
  color: var(--text-muted);
}
.theme-hint b {
  color: var(--text-secondary);
}

/* 字号控制 */
.font-size-control {
  display: inline-flex;
  align-items: center;
  gap: 8px;
}
.font-size-input {
  width: 56px;
  height: 32px;
  text-align: center;
  background: var(--bg-input);
  border: 1px solid var(--border);
  border-radius: 8px;
  color: var(--text-primary);
  font-size: 14px;
  outline: none;
}
.font-size-input:focus {
  border-color: var(--accent);
}
.font-size-unit {
  font-size: 13px;
  color: var(--text-muted);
  margin-right: 4px;
}
.fs-btn {
  width: 32px;
  height: 32px;
  display: flex;
  align-items: center;
  justify-content: center;
  background: var(--bg-input);
  border: 1px solid var(--border);
  border-radius: 8px;
  color: var(--text-secondary);
  cursor: pointer;
  transition: all 0.15s;
}
.fs-btn:hover {
  border-color: var(--accent);
  color: var(--accent);
}
</style>
