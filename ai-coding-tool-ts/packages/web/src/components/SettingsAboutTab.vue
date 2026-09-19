<template>
  <div class="about-tab">
    <SettingCard title="关于" desc="{{ BRAND.full }} — 类 Claude Code 的本地 AI 编程工坊">
      <div class="about-content">
        <div class="about-logo">
          <svg width="48" height="48" viewBox="0 0 64 64" fill="none">
            <circle cx="32" cy="32" r="28" fill="var(--bg-input)" />
            <rect x="16" y="20" width="32" height="28" rx="5" fill="var(--accent)" />
            <circle cx="44" cy="28" r="5" fill="#16161e" />
            <circle cx="44" cy="39" r="5" fill="#16161e" />
          </svg>
          <div class="about-title">
            <strong>{{ BRAND.full }}</strong>
            <span>{{ BRAND.name }} V3</span>
          </div>
        </div>

        <div class="about-info">
          <div class="info-row"><span>版本</span><strong>v0.1.0</strong></div>
          <div class="info-row"><span>运行模式</span><strong>本地优先</strong></div>
          <div class="info-row"><span>数据存储</span><strong>~/.mofang（不上云）</strong></div>
          <div class="info-row"><span>UI 主题</span><strong>{{ themeLabel }}</strong></div>
        </div>

        <div class="about-links">
          <a href="#" @click.prevent>使用文档</a>
          <a href="#" @click.prevent>问题反馈</a>
          <a href="#" @click.prevent>讨论区</a>
        </div>

        <p class="about-footer">
          构建：{{ buildTime }}<br />
          双栈策略：TypeScript 先写框架（验证架构） + Java 同步实现（验证能力）
        </p>
      </div>
    </SettingCard>
  </div>
</template>

<script setup lang="ts">
import { BRAND } from "../config/brand";
import { computed } from "vue";
import { useSettingsStore } from "../stores/settings";
import SettingCard from "./SettingCard.vue";

const settingsStore = useSettingsStore();
const buildTime = new Date().toLocaleString("zh-CN", { hour12: false });

const themeLabel = computed(() => {
  const map: Record<string, string> = { dark: "深色", light: "浅色", system: "跟随系统" };
  return map[settingsStore.settings.theme] || settingsStore.settings.theme;
});
</script>

<style scoped>
.about-tab { display: flex; flex-direction: column; gap: 20px; }

.about-content {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 20px;
  /* 水平留白交由 SettingCard 的 .sc-body 统一提供，这里只调垂直节奏 */
  padding: 4px 0 6px;
  text-align: center;
}

.about-logo {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 12px;
}
.about-title {
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.about-title strong {
  font-size: 18px;
  font-weight: 700;
  color: var(--text-primary);
}
.about-title span {
  font-size: 13px;
  color: var(--text-muted);
}

.about-info {
  width: 100%;
  max-width: 360px;
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 16px;
  background: var(--bg-input);
  border: 1px solid var(--border);
  border-radius: 10px;
}
.info-row {
  display: flex;
  justify-content: space-between;
  font-size: 13px;
  color: var(--text-secondary);
}
.info-row strong {
  color: var(--text-primary);
  font-weight: 600;
}

.about-links {
  display: flex;
  gap: 16px;
  font-size: 13px;
}
.about-links a {
  color: var(--accent);
  text-decoration: none;
  cursor: pointer;
  font-weight: 500;
}
.about-links a:hover { text-decoration: underline; }

.about-footer {
  font-size: 12px;
  color: var(--text-muted);
  line-height: 1.6;
  margin: 0;
}
</style>
