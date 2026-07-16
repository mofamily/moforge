<template>
  <div class="status-bar">
    <div class="sb-left">
      <span class="sb-item">
        <span class="sb-dot" :class="agentReady ? 'dot-on' : 'dot-off'"></span>
        {{ agentReady ? 'Agent 就绪' : 'Agent 未初始化' }}
      </span>
      <span class="sb-item">
        UI:
        <select v-model="currentUiVersion" class="model-select" @change="handleUiVersionChange">
          <option value="v1">V1 经典</option>
          <option value="v2">V2 新版</option>
          <option value="v3">V3 终态</option>
        </select>
      </span>
      <span class="sb-item">
        模型:
        <select v-model="activeId" class="model-select" @change="handleModelChange">
          <option v-for="p in settingsStore.settings.providers" :key="p.id" :value="p.id">
            {{ p.name }} ({{ p.model }})
          </option>
        </select>
      </span>
    </div>
    <div class="sb-right">
      <button class="sb-btn" @click="settingsStore.toggleTheme()" :title="themeBtnTitle">
        {{ themeBtnIcon }}
      </button>
      <button class="sb-btn" @click="settingsStore.toggleSettings" title="设置">
        #
      </button>
      <span class="sb-item">v0.1.0</span>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { useSettingsStore } from "../stores/settings";
import { useAgent } from "../composables/useAgent";

/**
 * 顶部状态栏 — 展示 Agent 就绪态、UI 版本切换、模型选择，以及主题/设置入口。
 *
 * 无 props；直接读写 settingsStore 与 agent。emits 无。
 */
const settingsStore = useSettingsStore();
const agent = useAgent();

const agentReady = computed(() => agent.isReady.value);

// 本地回显值，避免直接改写 store 前先同步显示
const activeId = ref(settingsStore.settings.activeProvider);
const currentUiVersion = ref(settingsStore.uiVersion);

// 暗色显示太阳（点击切亮），亮色显示月亮（点击切暗）
const themeBtnIcon = computed(() => settingsStore.settings.theme === "dark" ? "\u2600" : "\u263D");
const themeBtnTitle = computed(() => settingsStore.settings.theme === "dark" ? "切换亮色主题" : "切换暗色主题");

watch(() => settingsStore.settings.activeProvider, (id) => {
  activeId.value = id;
});

watch(() => settingsStore.uiVersion, (v) => {
  currentUiVersion.value = v;
});

function handleModelChange() {
  settingsStore.setActiveProvider(activeId.value);
  settingsStore.saveToServer();
}

function handleUiVersionChange() {
  const v = currentUiVersion.value;
  settingsStore.setUiVersion(v);
  // V3 为独立入口（index-v3.html），V1/V2 共用 index.html 入口。
  // 跨入口切换时整页跳转，保证 Monaco / Element Plus 正确加载与组件树重建；
  // 同入口内切换（v1↔v2）不跳转，由 App.vue 的 v-if 响应式处理。
  const onV3 = window.location.pathname.endsWith("index-v3.html");
  const targetV3 = v === "v3";
  if (targetV3 !== onV3) {
    window.location.href = targetV3 ? "index-v3.html" : "index.html";
  }
}
</script>

<style scoped>
.status-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 6px 16px;
  background: var(--bg-secondary);
  border-bottom: 1px solid var(--border);
  font-size: 12px;
  color: var(--text-muted);
}

.sb-left,
.sb-right {
  display: flex;
  align-items: center;
  gap: 16px;
}

.sb-item {
  display: flex;
  align-items: center;
  gap: 6px;
}

.sb-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
}

.dot-on {
  background: var(--success);
}

.dot-off {
  background: var(--warning);
}

.sb-btn {
  background: none;
  border: 1px solid var(--border);
  color: var(--text-muted);
  width: 24px;
  height: 24px;
  border-radius: 4px;
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 12px;
}

.sb-btn:hover {
  background: var(--bg-input);
  color: var(--text-primary);
}

.model-select {
  background: var(--bg-input);
  color: var(--text-primary);
  border: 1px solid var(--border);
  border-radius: 4px;
  padding: 2px 6px;
  font-size: 12px;
  font-family: inherit;
  cursor: pointer;
  outline: none;
  max-width: 200px;
}

.model-select:hover {
  border-color: var(--accent);
}

.model-select:focus {
  border-color: var(--accent);
}

.model-select option {
  background: var(--bg-secondary);
  color: var(--text-primary);
}
</style>
