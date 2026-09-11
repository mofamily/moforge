<template>
  <div class="data-tab">
    <SettingCard title="存储位置" desc="工作目录与本地缓存位置">
      <SettingRow title="当前工作目录" desc="在左侧「项目文件」区可随时切换">
        <input
          class="path-input"
          :value="projectStore.rootPath"
          readonly
          placeholder="未选择工作目录"
        />
      </SettingRow>

      <SettingRow title="本地存储路径" desc="包含配置、消息历史、Agent 任务快照与变更日志，不上云">
        <input class="path-input" value="~/.ai-coding-tool" readonly />
      </SettingRow>
    </SettingCard>

    <SettingCard title="提供商概览" desc="已配置的模型服务及其 Key 状态">
      <div class="provider-list">
        <div v-for="p in settingsStore.settings.providers" :key="p.id" class="provider-item">
          <span class="provider-name">{{ p.name }}</span>
          <span class="provider-url">{{ p.baseURL }}</span>
          <span class="provider-key" :class="{ ready: !!p.apiKey }">
            {{ p.apiKey ? '已配置 Key' : '待配置 Key' }}
          </span>
        </div>
      </div>
    </SettingCard>

    <SettingCard title="危险操作" desc="请谨慎执行以下操作">
      <SettingRow title="清空本地缓存" desc="清空后所有 localStorage 配置会重置（后端 config.json 不受影响），用于排查 UI bug">
        <button class="danger-btn" @click="handleClearLocalStorage">清空缓存</button>
      </SettingRow>
    </SettingCard>
  </div>
</template>

<script setup lang="ts">
import { useProjectStore } from "../stores/project";
import { useSettingsStore } from "../stores/settings";
import SettingCard from "./SettingCard.vue";
import SettingRow from "./SettingRow.vue";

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
.data-tab { display: flex; flex-direction: column; gap: 20px; }

.path-input {
  width: 260px;
  height: 36px;
  padding: 0 12px;
  background: var(--bg-input);
  border: 1px solid var(--border);
  border-radius: 8px;
  color: var(--text-primary);
  font-size: 13px;
  font-family: var(--font-mono, monospace);
  outline: none;
}

.provider-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 0 20px 16px;
}
.provider-item {
  display: grid;
  grid-template-columns: 120px 1fr auto;
  gap: 12px;
  align-items: center;
  padding: 10px 12px;
  background: var(--bg-input);
  border: 1px solid var(--border);
  border-radius: 8px;
  font-size: 13px;
}
.provider-name { font-weight: 600; color: var(--text-primary); }
.provider-url {
  font-family: var(--font-mono, monospace);
  font-size: 12px;
  color: var(--text-muted);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.provider-key {
  font-size: 11px;
  padding: 3px 10px;
  border-radius: 999px;
  background: var(--bg-secondary);
  color: var(--text-muted);
}
.provider-key.ready {
  background: rgba(var(--success-rgb, 47, 168, 79), 0.12);
  color: var(--success);
}

.danger-btn {
  height: 34px;
  padding: 0 16px;
  background: transparent;
  color: var(--danger);
  border: 1px solid var(--danger);
  border-radius: 8px;
  cursor: pointer;
  font-size: 13px;
  font-weight: 500;
  transition: all 0.15s;
}
.danger-btn:hover {
  background: rgba(var(--danger-rgb, 224, 68, 94), 0.08);
}
</style>
