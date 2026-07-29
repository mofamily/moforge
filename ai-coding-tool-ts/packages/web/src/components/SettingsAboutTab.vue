<template>
  <section class="stab-body">
    <h4 class="stab-title">关于</h4>
    <p class="stab-desc">ai-coding-tool — 类 Claude Code 的本地 AI 编程助手。</p>

    <div class="stab-info-grid">
      <div class="stab-info-row"><span>版本</span><strong>v0.1.0</strong></div>
      <div class="stab-info-row"><span>运行模式</span><strong>本地优先</strong></div>
      <div class="stab-info-row"><span>数据存储</span><strong>~/.ai-coding-tool（不上云）</strong></div>
      <div class="stab-info-row"><span>UI 主题</span><strong>{{ settingsStore.settings.theme }}</strong></div>
    </div>

    <div class="stab-links">
      <a href="#" @click.prevent>📖 使用文档</a>
      <a href="#" @click.prevent>🐞 问题反馈</a>
      <a href="#" @click.prevent>💬 讨论区</a>
    </div>

    <p class="stab-footer">
      构建：{{ buildTime }}<br />
      双栈策略：TypeScript 先写框架（验证架构） + Java 同步实现（验证能力）。
    </p>
  </section>
</template>

<script setup lang="ts">
import { useSettingsStore } from "../stores/settings";
const settingsStore = useSettingsStore();
const buildTime = new Date().toLocaleString("zh-CN", { hour12: false });
</script>

<style scoped>
.stab-body { display: flex; flex-direction: column; gap: 16px; }
.stab-title { font-size: 16px; font-weight: 600; margin: 0; }
.stab-desc { font-size: 13px; color: var(--text-muted); margin: 0; line-height: 1.6; }
.stab-info-grid {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 12px 14px;
  background: var(--bg-input);
  border-radius: var(--radius);
}
.stab-info-row { display: flex; justify-content: space-between; font-size: 13px; color: var(--text-secondary); }
.stab-info-row strong { color: var(--text-primary); font-weight: 600; }
.stab-links { display: flex; gap: 14px; font-size: 13px; }
.stab-links a { color: var(--accent); text-decoration: none; cursor: pointer; }
.stab-links a:hover { text-decoration: underline; }
.stab-footer { font-size: 11px; color: var(--text-muted); line-height: 1.6; margin: 0; }
</style>
