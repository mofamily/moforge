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

const settingsStore = useSettingsStore();
const agent = useAgent();

const agentReady = computed(() => agent.isReady.value);

const activeId = ref(settingsStore.settings.activeProvider);
const currentUiVersion = ref(settingsStore.uiVersion);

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
  settingsStore.setUiVersion(currentUiVersion.value);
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
