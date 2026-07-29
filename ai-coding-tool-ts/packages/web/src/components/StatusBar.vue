<template>
  <div class="status-bar">
    <div class="sb-left">
      <!-- 问题3：Agent 三态 — 就绪（绿）/ 运行中（蓝转圈）/ 错误（红 tooltip 详情） -->
      <span class="sb-item sb-status" :class="`status-${status}`" :title="statusTitle">
        <span class="sb-dot">
          <el-icon v-if="status === 'running'" class="sb-spin"><Loading /></el-icon>
        </span>
        {{ statusLabel }}
      </span>
      <span class="sb-item">
        UI:
        <select v-model="currentUiVersion" class="model-select" @change="handleUiVersionChange">
          <option value="v1">V1 经典</option>
          <option value="v2">V2 新版</option>
          <option value="v3">V3 终态</option>
        </select>
      </span>
      <!-- P2-模型二级：先选厂商，再选该厂商下的模型（视觉上是两步，而不是把
           厂商名和模型名糊在一个 option 里，让用户不知道"通义千问"也可以列 kimi/Minimax） -->
      <span class="sb-item sb-model-group">
        <select
          v-model="activeId"
          class="model-select"
          @change="handleProviderChange"
          title="选择厂商（Provider）"
        >
          <option v-for="p in providers" :key="p.id" :value="p.id">{{ p.name }}</option>
        </select>
        <span class="sb-sep">·</span>
        <select
          :value="currentModel"
          class="model-select model-select-wide"
          @change="handleModelChange"
          title="选择模型（Model）"
        >
          <option v-for="m in currentProviderModels" :key="m.id" :value="m.id">{{ m.name }}</option>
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
import { Loading } from "@element-plus/icons-vue";

/**
 * 顶部状态栏 — 展示 Agent 状态、UI 版本切换、模型二级选择（厂商→模型），
 * 以及主题/设置入口。
 *
 * Agent 状态三态：error（红，hover 显示详情）/ running（蓝，转圈）/ ready（绿）。
 */
const settingsStore = useSettingsStore();
const agent = useAgent();

// 问题3：Agent 状态机 — error > running > ready（互斥，error 优先）
const status = computed<"ready" | "running" | "error">(() => {
  if (agent.error.value) return "error";
  if (agent.isRunning.value) return "running";
  if (!agent.isReady.value) return "error"; // 未初始化也按 error 处理，避免误导
  return "ready";
});

const statusLabel = computed(() => {
  switch (status.value) {
    case "error": return agent.isReady.value ? "Agent 出错" : "Agent 未初始化";
    case "running": return "Agent 运行中";
    case "ready": return "Agent 就绪";
  }
});

const statusTitle = computed(() => {
  if (status.value === "error" && agent.error.value) return `错误：${agent.error.value}`;
  if (!agent.isReady.value) return "Agent 尚未完成初始化";
  return "";
});

// === 模型二级选择（P2） ===
const providers = computed(() => settingsStore.settings.providers || []);
const activeId = ref(settingsStore.settings.activeProvider);
const currentModel = computed(() => settingsStore.activeProvider?.model || "");

/** 当前厂商下的可用模型列表 — 后端按 activeProvider 拉回的最新列表 */
const currentProviderModels = computed(() => {
  if (settingsStore.availableModels.length > 0) {
    return settingsStore.availableModels;
  }
  // 后端未拉回（如网络异常）回退到 provider 的默认 model，构造单选项，避免下拉空白
  const cur = settingsStore.activeProvider;
  return cur ? [{ id: cur.model, name: cur.model }] : [];
});

// 监听 activeProvider → 重新拉模型列表
watch(activeId, async (pid) => {
  if (!pid) return;
  await settingsStore.fetchModels(pid);
  // 厂商切换后，若 currentModel 仍指向旧厂商的默认 model，保持现状即可
  // 用户可在第二个下拉里主动选
}, { immediate: true });

function handleProviderChange() {
  settingsStore.setActiveProvider(activeId.value);
  settingsStore.saveToServer();
}

function handleModelChange(e: Event) {
  const v = (e.target as HTMLSelectElement).value;
  settingsStore.setActiveModel(v);
  settingsStore.saveToServer();
}

// === UI 版本 / 主题 ===
const currentUiVersion = ref(settingsStore.uiVersion);

const themeBtnIcon = computed(() => settingsStore.settings.theme === "dark" ? "\u2600" : "\u263D");
const themeBtnTitle = computed(() => settingsStore.settings.theme === "dark" ? "切换亮色主题" : "切换暗色主题");

watch(() => settingsStore.settings.activeProvider, (id) => {
  activeId.value = id;
});

watch(() => settingsStore.uiVersion, (v) => {
  currentUiVersion.value = v;
});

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
  display: inline-flex;
  align-items: center;
  justify-content: center;
}

/* 问题3：Agent 三态配色 */
.status-ready  .sb-dot { background: var(--success); }
.status-running .sb-dot { background: var(--accent); }
.status-error  .sb-dot { background: var(--danger); }

.status-ready  { color: var(--text-secondary); }
.status-running { color: var(--accent); }
.status-error  { color: var(--danger); }

.sb-spin {
  font-size: 12px;
  color: #1e1e2e;
  animation: sb-rotate 1s linear infinite;
}
@keyframes sb-rotate {
  from { transform: rotate(0deg); }
  to { transform: rotate(360deg); }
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

/* P2：模型二级分隔 */
.sb-model-group {
  display: flex;
  align-items: center;
  gap: 6px;
}
.sb-sep {
  color: var(--text-muted);
  opacity: 0.5;
}
.model-select-wide {
  max-width: 220px;
}
</style>
