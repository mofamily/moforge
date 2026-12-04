<template>
  <div class="about-tab">
    <SettingCard title="关于" :desc="aboutDesc">
      <div class="about-content">
        <div class="about-logo">
          <!-- 品牌视觉规范 §2：朱砂底 + 宣纸墨滴，方印孔寓意「器出于墨」 -->
          <svg width="48" height="48" viewBox="0 0 96 96" role="img" :aria-label="BRAND.full">
            <defs>
              <linearGradient id="aboutBg" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0" stop-color="#AB4A2C" />
                <stop offset="1" stop-color="#8C3620" />
              </linearGradient>
            </defs>
            <rect width="96" height="96" rx="21.6" fill="url(#aboutBg)" />
            <path
              fill-rule="evenodd"
              d="M48 18 C42 32 24 46 24 63 C24 77 34 86 48 86 C62 86 72 77 72 63 C72 46 54 32 48 18 Z M40 57 H56 V72 H40 Z"
              fill="#F6EFE4"
            />
          </svg>
          <div class="about-title">
            <strong>{{ BRAND.full }}</strong>
            <span>{{ BRAND.name }} V3</span>
          </div>
        </div>

        <div class="about-info">
          <div class="info-row"><span>版本</span><strong>v0.1.0</strong></div>
          <div class="info-row"><span>运行模式</span><strong>本地优先</strong></div>
          <div class="info-row"><span>数据存储</span><strong>~/.moforge（不上云）</strong></div>
          <div class="info-row"><span>UI 主题</span><strong>{{ themeLabel }}</strong></div>
        </div>

        <div class="about-links">
          <a href="#" @click.prevent>使用文档</a>
          <a href="#" @click.prevent>问题反馈</a>
          <a href="#" @click.prevent>讨论区</a>
        </div>

        <p class="about-footer">
          构建：{{ buildTime }}<br />
          墨坊以 TypeScript 实现为主，Java 版用于同步验证架构可行性；两者均在本地运行。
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

/**
 * 关于页一句话定位（产品定义口径）。
 * 原实现把 `{{ BRAND.full }}` 写进**静态属性** `desc="..."`，Vue 不解析属性值里的插值，
 * 于是界面上原样显示花括号；且「类 Claude Code」是早期内部类比，不是产品对外定位。
 * 现改为计算属性 + 品牌语：墨坊 = 造器，本地优先、数据全留本机。
 */
const aboutDesc = computed(() => `${BRAND.full} — 造器于墨，本地优先的 AI 编程工坊；数据与模型凭据全部留在本机。`);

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
