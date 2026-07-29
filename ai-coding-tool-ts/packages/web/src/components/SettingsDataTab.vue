<template>
  <section class="stab-body">
    <h4 class="stab-title">数据</h4>
    <p class="stab-desc">工作目录、缓存位置与会话存档位置都在这里。</p>

    <div class="stab-field">
      <label>当前工作目录</label>
      <input :value="projectStore.rootPath" readonly placeholder="未选择工作目录" />
      <p class="stab-hint-inline">在左侧「项目文件」区可随时切换工作目录，或在 FileTree 顶部重新输入路径。</p>
    </div>

    <div class="stab-field">
      <label>本地存储路径（~/.ai-coding-tool）</label>
      <input value="~/.ai-coding-tool" readonly />
      <p class="stab-hint-inline">包含配置、消息历史、Agent 任务快照与变更日志。本地优先，不上云。</p>
    </div>

    <div class="stab-field">
      <label>提供商概览</label>
      <ul class="stab-providers">
        <li v-for="p in settingsStore.settings.providers" :key="p.id">
          <span class="stab-p-name">{{ p.name }}</span>
          <span class="stab-p-url">{{ p.baseURL }}</span>
          <span class="stab-p-key" :class="{ ready: !!p.apiKey }">
            {{ p.apiKey ? '已配置 Key' : '待配置 Key' }}
          </span>
        </li>
      </ul>
    </div>

    <div class="stab-danger">
      <p class="stab-danger-title">危险操作</p>
      <button class="stab-danger-btn" @click="handleClearLocalStorage">清空本地缓存</button>
      <p class="stab-danger-hint">清空后所有 localStorage 配置会重置（后端配置不动）。一般用于排查 UI bug。</p>
    </div>
  </section>
</template>

<script setup lang="ts">
import { useProjectStore } from "../stores/project";
import { useSettingsStore } from "../stores/settings";

const projectStore = useProjectStore();
const settingsStore = useSettingsStore();

function handleClearLocalStorage() {
  if (!confirm("确认清空所有 localStorage 缓存？\n（后端 ~/.ai-coding-tool/config.json 不受影响）")) return;
  for (const k of ["aitool-config", "ai-tool-theme", "ai-tool-ui-version", "v3-file-ratio"]) {
    localStorage.removeItem(k);
  }
  alert("已清空。页面将刷新。");
  location.reload();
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
  font-size: 13px;
  font-family: var(--font-mono, monospace);
  outline: none;
}
.stab-hint-inline { font-size: 12px; color: var(--text-muted); margin: 0; }
.stab-providers { list-style: none; padding: 0; margin: 0; display: flex; flex-direction: column; gap: 8px; }
.stab-providers li {
  display: grid;
  grid-template-columns: 1fr 2fr auto;
  gap: 10px;
  align-items: center;
  padding: 8px 12px;
  background: var(--bg-input);
  border-radius: var(--radius);
  font-size: 13px;
}
.stab-p-name { font-weight: 600; }
.stab-p-url { font-family: var(--font-mono, monospace); font-size: 12px; color: var(--text-muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.stab-p-key { font-size: 11px; padding: 2px 8px; border-radius: 10px; background: var(--bg-secondary); color: var(--text-muted); }
.stab-p-key.ready { background: rgba(34, 197, 94, 0.15); color: #16a34a; }

.stab-danger {
  margin-top: 12px;
  padding: 12px 14px;
  border: 1px dashed #d97706;
  border-radius: var(--radius);
}
.stab-danger-title { font-size: 13px; font-weight: 600; color: #d97706; margin: 0 0 8px; }
.stab-danger-btn {
  background: transparent;
  color: #d97706;
  border: 1px solid #d97706;
  padding: 6px 14px;
  border-radius: var(--radius);
  cursor: pointer;
  font-size: 13px;
}
.stab-danger-btn:hover { background: rgba(217, 119, 6, 0.08); }
.stab-danger-hint { font-size: 12px; color: var(--text-muted); margin: 8px 0 0; }
</style>
