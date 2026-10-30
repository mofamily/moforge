<template>
  <div class="settings-overlay" @click.self="$emit('close')">
    <div class="settings-panel" role="dialog" aria-modal="true" aria-labelledby="settings-title">
      <header class="sp-header">
        <h3 id="settings-title">设置</h3>
        <button class="sp-close" @click="$emit('close')" aria-label="关闭">
          <el-icon><Close /></el-icon>
        </button>
      </header>

      <div class="sp-body">
        <!-- 左侧分类菜单（分组） -->
        <nav class="sp-nav" aria-label="设置分类">
          <div v-for="group in groups" :key="group.id" class="sp-nav-group">
            <div class="sp-nav-group-label">{{ group.label }}</div>
            <button
              v-for="tab in group.tabs"
              :key="tab.id"
              class="sp-nav-item"
              :class="{ active: activeTab === tab.id }"
              @click="activeTab = tab.id"
            >
              <span class="sp-nav-icon">
                <component :is="tab.icon" />
              </span>
              <span class="sp-nav-label">{{ tab.label }}</span>
            </button>
          </div>
        </nav>

        <!-- 右侧内容区 -->
        <main class="sp-content">
          <component :is="activeComponent" />
        </main>
      </div>

      <footer class="sp-footer">
        <div class="sp-footer-left">
          <span v-if="saveStatus === 'success'" class="sp-save-status success">
            <el-icon><Check /></el-icon> 设置已保存
          </span>
          <span v-if="saveStatus === 'error'" class="sp-save-status error">
            <el-icon><Warning /></el-icon> 保存失败，请重试
          </span>
        </div>
        <button class="sp-save-btn" :disabled="saving" @click="handleSave">
          <span v-if="saving" class="sp-save-spin"><el-icon class="is-loading"><Loading /></el-icon></span>
          {{ saving ? '保存中…' : '保存设置' }}
        </button>
      </footer>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, shallowRef, markRaw, watch } from "vue";
import {
  Close,
  Check,
  Warning,
  Loading,
  Cpu,
  Brush,
  Key,
  Connection,
  Monitor,
  Cloudy,
  MagicStick,
  InfoFilled,
  Grid,
  Search,
} from "@element-plus/icons-vue";
import { useSettingsStore } from "../stores/settings";

import SettingsModelTab from "./SettingsModelTab.vue";
import SettingsAgentTab from "./SettingsAgentTab.vue";
import SettingsPermissionTab from "./SettingsPermissionTab.vue";
import SettingsCapabilityTab from "./SettingsCapabilityTab.vue";
import SettingsAppearanceTab from "./SettingsAppearanceTab.vue";
import SettingsMemoryTab from "./SettingsMemoryTab.vue";
import SettingsDataTab from "./SettingsDataTab.vue";
import SettingsShortcutsTab from "./SettingsShortcutsTab.vue";
import SettingsAboutTab from "./SettingsAboutTab.vue";
import SettingsSemanticTab from "./SettingsSemanticTab.vue";

/**
 * SettingsPanel —— 设置主壳（左侧分组导航 + 右侧动态内容）。
 * 参考 墨坊 / 现代桌面应用：左侧菜单分组，右侧卡片式表单。
 */
const emit = defineEmits<{ close: [] }>();

const settingsStore = useSettingsStore();

const tabs = [
  { id: 'model',       icon: markRaw(Cpu),        label: '模型' },
  { id: 'appearance',  icon: markRaw(Brush),      label: '外观' },
  { id: 'shortcuts',   icon: markRaw(MagicStick), label: '快捷键' },
  { id: 'agent',       icon: markRaw(Connection), label: 'Agent' },
  { id: 'capability',  icon: markRaw(Grid),       label: '能力' },
  { id: 'permission',  icon: markRaw(Key),         label: '权限' },
  { id: 'memory',      icon: markRaw(Cloudy),     label: '记忆' },
  { id: 'semantic',   icon: markRaw(Search),     label: '语义检索' },
  { id: 'data',        icon: markRaw(Monitor),    label: '数据' },
  { id: 'about',       icon: markRaw(InfoFilled),  label: '关于' },
] as const;

const groups = [
  { id: 'general', label: '通用', tabs: tabs.filter((t) => ['model', 'appearance', 'shortcuts'].includes(t.id)) },
  { id: 'agent',   label: 'Agent', tabs: tabs.filter((t) => ['agent', 'capability', 'permission', 'memory', 'semantic'].includes(t.id)) },
  { id: 'system',  label: '系统', tabs: tabs.filter((t) => ['data', 'about'].includes(t.id)) },
];

const components: Record<string, any> = {
  model: markRaw(SettingsModelTab),
  agent: markRaw(SettingsAgentTab),
  capability: markRaw(SettingsCapabilityTab),
  permission: markRaw(SettingsPermissionTab),
  appearance: markRaw(SettingsAppearanceTab),
  memory: markRaw(SettingsMemoryTab),
  data: markRaw(SettingsDataTab),
  shortcuts: markRaw(SettingsShortcutsTab),
  about: markRaw(SettingsAboutTab),
  semantic: markRaw(SettingsSemanticTab),
};

const activeTab = ref<typeof tabs[number]['id']>('model');
const activeComponent = computed(() => components[activeTab.value]);

// #74：若打开设置时指定了目标 tab（如从「语义检索未启用」提示跳转），自动切到该 tab
watch(
  () => settingsStore.isOpen,
  (open) => {
    if (open) {
      const t = settingsStore.consumePendingTab();
      if (t && components[t]) activeTab.value = t as typeof activeTab.value;
    }
  },
);

const saving = ref(false);
const saveStatus = ref<"" | "success" | "error">("");

/** 保存：先写 localStorage 兜底，再同步到后端；成功后 800ms 自动关闭。 */
async function handleSave() {
  saving.value = true;
  saveStatus.value = "";
  try {
    localStorage.setItem("mofang-config", JSON.stringify(settingsStore.settings));
    await settingsStore.saveToServer();
    saveStatus.value = "success";
    setTimeout(() => {
      emit('close');
      saveStatus.value = "";
    }, 800);
  } catch {
    saveStatus.value = "error";
    setTimeout(() => { saveStatus.value = ""; }, 3000);
  } finally {
    saving.value = false;
  }
}
</script>

<style scoped>
.settings-overlay {
  position: fixed;
  inset: 0;
  background: rgba(0, 0, 0, 0.5);
  display: flex;
  align-items: center;
  justify-content: center;
  z-index: 100;
  backdrop-filter: blur(2px);
}

.settings-panel {
  width: min(1120px, 95vw);
  height: min(860px, 92vh);
  background: var(--bg-primary);
  border: 1px solid var(--border);
  border-radius: 16px;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  box-shadow: 0 24px 60px rgba(0, 0, 0, 0.45);
}

.sp-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 16px 20px;
  border-bottom: 1px solid var(--border);
  flex-shrink: 0;
  background: var(--bg-secondary);
}
.sp-header h3 {
  font-size: 16px;
  font-weight: 600;
  margin: 0;
  color: var(--text-primary);
}
.sp-close {
  width: 32px;
  height: 32px;
  display: flex;
  align-items: center;
  justify-content: center;
  background: transparent;
  border: none;
  color: var(--text-muted);
  border-radius: 8px;
  cursor: pointer;
  font-size: 16px;
  transition: background 0.15s, color 0.15s;
}
.sp-close:hover {
  color: var(--text-primary);
  background: var(--bg-input);
}

.sp-body {
  flex: 1;
  display: flex;
  min-height: 0;
}

/* 左侧分组菜单 */
.sp-nav {
  width: 200px;
  flex-shrink: 0;
  padding: 16px 12px;
  border-right: 1px solid var(--border);
  background: var(--bg-secondary);
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 18px;
}
.sp-nav-group-label {
  font-size: 11px;
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.6px;
  color: var(--text-muted);
  padding: 0 10px;
  margin-bottom: 6px;
}
.sp-nav-item {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 8px 10px;
  border-radius: 8px;
  background: transparent;
  border: none;
  color: var(--text-secondary);
  font-size: 13px;
  cursor: pointer;
  text-align: left;
  transition: background 0.15s, color 0.15s;
  width: 100%;
}
.sp-nav-item:hover {
  background: var(--bg-input);
  color: var(--text-primary);
}
.sp-nav-item.active {
  background: rgba(var(--accent-rgb), 0.12);
  color: var(--accent);
  font-weight: 600;
}
.sp-nav-icon {
  width: 18px;
  height: 18px;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 14px;
}
.sp-nav-label { line-height: 1; }

/* 右侧内容 */
.sp-content {
  flex: 1;
  padding: 24px;
  overflow-y: auto;
  min-width: 0;
  background: var(--bg-primary);
}

/* footer */
.sp-footer {
  padding: 14px 20px;
  border-top: 1px solid var(--border);
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 12px;
  flex-shrink: 0;
  background: var(--bg-secondary);
}
.sp-footer-left {
  display: flex;
  align-items: center;
  gap: 8px;
}
.sp-save-status {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 13px;
  font-weight: 500;
}
.sp-save-status.success { color: var(--success); }
.sp-save-status.error { color: var(--danger); }
.sp-save-btn {
  background: var(--accent);
  color: #ffffff;
  border: none;
  padding: 8px 22px;
  border-radius: 8px;
  font-size: 14px;
  font-weight: 600;
  cursor: pointer;
  transition: background 0.15s, transform 0.1s;
  display: inline-flex;
  align-items: center;
  gap: 6px;
}
.sp-save-btn:hover:not(:disabled) { background: var(--accent-hover); }
.sp-save-btn:active:not(:disabled) { transform: translateY(1px); }
.sp-save-btn:disabled { opacity: 0.65; cursor: not-allowed; }
.sp-save-spin { display: inline-flex; align-items: center; }
</style>
