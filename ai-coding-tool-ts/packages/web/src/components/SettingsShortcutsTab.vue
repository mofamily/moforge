<template>
  <div class="shortcuts-tab">
    <SettingCard title="快捷键" desc="常用操作的键盘快捷方式（不可自定义，后续版本开放）">
      <ul class="shortcut-grid">
        <li v-for="s in shortcuts" :key="s.keys" class="shortcut-item">
          <kbd>{{ s.keys }}</kbd>
          <span>{{ s.desc }}</span>
        </li>
      </ul>
    </SettingCard>
  </div>
</template>

<script setup lang="ts">
import SettingCard from "./SettingCard.vue";

const shortcuts = [
  { keys: 'Enter',         desc: '发送消息（在输入框）' },
  { keys: 'Shift + Enter', desc: '换行（在输入框）' },
  { keys: 'Ctrl + K',      desc: '聚焦输入框' },
  { keys: 'Ctrl + /',      desc: '切换主题（预留）' },
  { keys: 'Ctrl + Home',   desc: '对话区跳到顶部' },
  { keys: 'Ctrl + End',    desc: '对话区跳到底部' },
  { keys: 'Esc',           desc: '关闭弹窗 / 取消中断 / 停止运行中任务' },
  { keys: 'Ctrl + .',      desc: '折叠 / 展开任务卡' },
  { keys: 'Ctrl + R',      desc: '一键重放当前任务' },
  { keys: 'Ctrl + Enter',  desc: '标注规划期思考并沉淀（📌）' },
];
</script>

<style scoped>
.shortcuts-tab { display: flex; flex-direction: column; gap: 20px; }

.shortcut-grid {
  list-style: none;
  /* SettingCard 的 .sc-body 已统一提供内边距，避免双倍留白 */
  padding: 0;
  margin: 0;
  display: grid;
  grid-template-columns: repeat(2, 1fr);
  gap: 10px;
}
.shortcut-item {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 9px 12px;
  background: var(--bg-input);
  border: 1px solid var(--border);
  border-radius: 8px;
  font-size: 13px;
  color: var(--text-secondary);
}
.shortcut-item kbd {
  flex-shrink: 0;
  font-family: var(--font-mono, monospace);
  background: var(--bg-secondary);
  border: 1px solid var(--border);
  padding: 3px 8px;
  border-radius: 5px;
  font-size: 11px;
  color: var(--text-primary);
  white-space: nowrap;
}
</style>
