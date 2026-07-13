<template>
  <div class="status-bar">
    <div class="sb-left">
      <span class="sb-item">
        <span class="sb-dot" :class="agentReady ? 'dot-on' : 'dot-off'"></span>
        {{ agentReady ? 'Agent 就绪' : 'Agent 未初始化' }}
      </span>
      <span class="sb-item" v-if="settingsStore.activeProvider">
        模型: {{ settingsStore.activeProvider.name }}
      </span>
    </div>
    <div class="sb-right">
      <button class="sb-btn" @click="settingsStore.toggleSettings" title="设置">
        ⚙
      </button>
      <span class="sb-item">v0.1.0</span>
    </div>
  </div>
</template>

<script setup lang="ts">
/**
 * StatusBar — 顶部状态栏。
 *
 * 组件职责：展示 Agent 就绪状态（绿 / 黄圆点）、当前激活模型名称，
 * 并提供打开设置面板的入口与版本号。Agent 就绪态来自 useAgent 的 isReady。
 */
import { computed } from "vue";
import { useSettingsStore } from "../stores/settings";
import { useAgent } from "../composables/useAgent";

const settingsStore = useSettingsStore();
const agent = useAgent();

const agentReady = computed(() => agent.isReady.value);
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
</style>
