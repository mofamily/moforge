<template>
  <section class="stab-body">
    <h4 class="stab-title">快捷键</h4>
    <p class="stab-desc">常用操作的键盘快捷方式。</p>

    <ul class="stab-shortcuts">
      <li v-for="s in shortcuts" :key="s.keys">
        <kbd>{{ s.keys }}</kbd>
        <span>{{ s.desc }}</span>
      </li>
    </ul>
  </section>
</template>

<script setup lang="ts">
const shortcuts = [
  { keys: 'Enter',          desc: '发送消息（在输入框）' },
  { keys: 'Shift + Enter',  desc: '换行（在输入框）' },
  { keys: 'Ctrl + K',       desc: '聚焦输入框' },
  { keys: 'Ctrl + /',       desc: '切换主题（预留）' },
  { keys: 'Ctrl + Home',    desc: '对话区跳到顶部' },
  { keys: 'Ctrl + End',     desc: '对话区跳到底部' },
  { keys: 'Esc',            desc: '关闭弹窗 / 取消中断 / 停止运行中的任务' },
  { keys: 'Ctrl + .',       desc: '折叠 / 展开任务卡' },
  { keys: 'Ctrl + R',       desc: '一键重放当前任务' },
  { keys: 'Ctrl + Enter',   desc: '标注规划期思考并沉淀（📌）' },
];
</script>

<style scoped>
.stab-body { display: flex; flex-direction: column; gap: 14px; }
.stab-title { font-size: 16px; font-weight: 600; margin: 0; }
.stab-desc { font-size: 13px; color: var(--text-muted); margin: 0; line-height: 1.6; }
.stab-shortcuts { list-style: none; padding: 0; margin: 0; display: grid; grid-template-columns: repeat(2, 1fr); gap: 10px; }
.stab-shortcuts li {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 8px 12px;
  background: var(--bg-input);
  border-radius: var(--radius);
  font-size: 13px;
  color: var(--text-secondary);
}
.stab-shortcuts kbd {
  font-family: var(--font-mono, monospace);
  background: var(--bg-secondary);
  border: 1px solid var(--border);
  padding: 2px 8px;
  border-radius: 4px;
  font-size: 11px;
  color: var(--text-primary);
}
</style>
