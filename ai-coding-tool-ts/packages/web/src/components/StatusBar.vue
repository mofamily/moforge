<template>
  <div class="status-bar">
    <div class="sb-left">
      <!-- 面板收起/展开：置于状态栏最左端，控制左侧栏（仅 V3 传入 showPanelToggles 时渲染） -->
      <button
        v-if="showPanelToggles"
        class="sb-btn sb-panel-toggle"
        :title="sidebarCollapsed ? '展开左侧栏' : '收起左侧栏'"
        @click="$emit('toggle-sidebar')"
      >{{ sidebarCollapsed ? '»' : '«' }}</button>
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
      <!-- 模型状态：只读展示「厂商 · 模型」。模型切换统一在底部输入卡完成（唯一可操作入口），
           此处不再放下拉，避免两处可改同一个值造成重复/困惑。 -->
      <span class="sb-item sb-model-group" title="当前厂商 · 模型（在底部输入框切换模型）">
        <span class="sb-provider-name">{{ activeProviderName }}</span>
        <span class="sb-sep">·</span>
        <span class="sb-model-name">{{ currentModel || "未选择模型" }}</span>
        <el-icon v-if="modelLoading" class="sb-model-loading" title="正在拉取模型列表…"><Loading /></el-icon>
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
      <!-- 面板收起/展开：置于状态栏最右端，控制右侧栏（仅 V3 传入 showPanelToggles 时渲染） -->
      <button
        v-if="showPanelToggles"
        class="sb-btn sb-panel-toggle"
        :title="rightCollapsed ? '展开右侧栏' : '收起右侧栏'"
        @click="$emit('toggle-right')"
      >{{ rightCollapsed ? '«' : '»' }}</button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { useSettingsStore } from "../stores/settings";
import { useAgent } from "../composables/useAgent";
import { Loading } from "@element-plus/icons-vue";

/**
 * 顶部状态栏 — 展示 Agent 状态、UI 版本切换、当前厂商·模型（只读状态），
 * 以及主题/设置入口；可选地在左右两端提供面板收起/展开按钮（V3 三栏布局用）。
 * 模型切换统一在底部输入卡的 ModelSelector 完成（此处只读，避免两处可改同一值）。
 *
 * Agent 状态三态：error（红，hover 显示详情）/ running（蓝，转圈）/ ready（绿）。
 *
 * props：
 * - showPanelToggles?: boolean 是否渲染左右面板收起/展开按钮（仅 V3 传入；V1/V2 不传则不渲染）。
 * - sidebarCollapsed?: boolean 左侧栏是否已收起（决定箭头方向）。
 * - rightCollapsed?: boolean 右侧栏是否已收起（决定箭头方向）。
 * emits：toggle-sidebar（切换左侧栏）、toggle-right（切换右侧栏）。
 */
withDefaults(
  defineProps<{
    showPanelToggles?: boolean;
    sidebarCollapsed?: boolean;
    rightCollapsed?: boolean;
  }>(),
  { showPanelToggles: false, sidebarCollapsed: false, rightCollapsed: false }
);
defineEmits<{ "toggle-sidebar": []; "toggle-right": [] }>();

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

// === 对话区模型切换（厂商选择在「设置」中完成，此处只读展示） ===
const activeProviderId = computed(() => settingsStore.settings.activeProvider || "");
const activeProviderName = computed(() => settingsStore.activeProvider?.name || "");
const currentModel = computed(() => settingsStore.activeProvider?.model || "");

/** 当前厂商模型列表是否正在实时拉取（顶部只读状态下仅作提示；模型列表供底部输入卡选择器使用） */
const modelLoading = computed(() => settingsStore.isModelLoading(activeProviderId.value));

// 监听 activeProvider（来自「设置」的切换）→ 重新拉模型列表（底部模型选择器依赖该缓存）
watch(activeProviderId, async (pid) => {
  if (!pid) return;
  await settingsStore.fetchModels(pid);
}, { immediate: true });

// === UI 版本 / 主题 ===
const currentUiVersion = ref(settingsStore.uiVersion);

/** 实际生效主题（system 时按系统偏好解析） */
const effectiveTheme = computed(() => {
  if (settingsStore.settings.theme !== "system") return settingsStore.settings.theme;
  return window.matchMedia?.("(prefers-color-scheme: dark)").matches ? "dark" : "light";
});
const themeBtnIcon = computed(() => effectiveTheme.value === "dark" ? "\u2600" : "\u263D");
const themeBtnTitle = computed(() => effectiveTheme.value === "dark" ? "切换亮色主题" : "切换暗色主题");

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

/* 面板收起/展开按钮（V3 三栏）：用强调色以便与主题/设置按钮区分 */
.sb-panel-toggle {
  color: var(--accent);
  border-color: var(--accent);
  font-size: 13px;
  font-weight: 700;
  line-height: 1;
}
.sb-panel-toggle:hover {
  background: var(--accent);
  color: #16161e;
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
.sb-provider-name {
  padding: 2px 6px;
  border-radius: 4px;
  font-size: 12px;
  color: var(--text);
  background: var(--bg-soft, rgba(128, 128, 128, 0.12));
  white-space: nowrap;
}
.sb-model-name {
  padding: 2px 6px;
  border-radius: 4px;
  font-size: 12px;
  color: var(--text-secondary);
  white-space: nowrap;
  max-width: 220px;
  overflow: hidden;
  text-overflow: ellipsis;
}
.sb-model-loading {
  font-size: 12px;
  color: var(--accent);
  animation: sb-rotate 1s linear infinite;
}
</style>
