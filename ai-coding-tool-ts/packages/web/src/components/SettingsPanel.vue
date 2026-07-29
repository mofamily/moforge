<template>
  <div class="settings-overlay" @click.self="$emit('close')">
    <div class="settings-panel">
      <header class="sp-header">
        <h3>设置</h3>
        <button class="sp-close" @click="$emit('close')" aria-label="关闭">×</button>
      </header>

      <div class="sp-body">
        <!-- 左侧分类菜单 -->
        <nav class="sp-nav">
          <button
            v-for="tab in tabs"
            :key="tab.id"
            class="sp-nav-item"
            :class="{ active: activeTab === tab.id }"
            @click="activeTab = tab.id"
          >
            <span class="sp-nav-icon">{{ tab.icon }}</span>
            <span>{{ tab.label }}</span>
          </button>
        </nav>

        <!-- 右侧内容区 -->
        <main class="sp-content">
          <component :is="activeComponent" />
        </main>
      </div>

      <footer class="sp-footer">
        <span v-if="saveStatus === 'success'" class="sp-save-status success">设置已保存</span>
        <span v-if="saveStatus === 'error'" class="sp-save-status error">保存失败，请重试</span>
        <button class="sp-save-btn" @click="handleSave" :disabled="saving">
          {{ saving ? '保存中...' : '保存设置' }}
        </button>
      </footer>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed } from "vue";
import { useSettingsStore } from "../stores/settings";

import SettingsModelTab from "./SettingsModelTab.vue";
import SettingsAgentTab from "./SettingsAgentTab.vue";
import SettingsPermissionTab from "./SettingsPermissionTab.vue";
import SettingsAppearanceTab from "./SettingsAppearanceTab.vue";
import SettingsMemoryTab from "./SettingsMemoryTab.vue";
import SettingsDataTab from "./SettingsDataTab.vue";
import SettingsShortcutsTab from "./SettingsShortcutsTab.vue";
import SettingsAboutTab from "./SettingsAboutTab.vue";

/**
 * SettingsPanel —— 设置主壳（左侧 220px 分类菜单 + 右侧动态内容）。
 * 参考 WorkBuddy 设计：8 个分类 tab，每个分类单独子组件，避免之前 5 段堆一列
 * 又窄又长的问题。
 */
const emit = defineEmits<{ close: [] }>();

const settingsStore = useSettingsStore();

/** 分类菜单：图标 + 标签 + 对应子组件 */
const tabs = [
  { id: 'model',       icon: '🤖', label: '模型',     component: SettingsModelTab },
  { id: 'agent',       icon: '🧠', label: 'Agent',   component: SettingsAgentTab },
  { id: 'permission',  icon: '🔐', label: '权限',     component: SettingsPermissionTab },
  { id: 'appearance',  icon: '🎨', label: '外观',     component: SettingsAppearanceTab },
  { id: 'memory',      icon: '💾', label: '记忆',     component: SettingsMemoryTab },
  { id: 'data',        icon: '📦', label: '数据',     component: SettingsDataTab },
  { id: 'shortcuts',   icon: '⌨',  label: '快捷键',  component: SettingsShortcutsTab },
  { id: 'about',       icon: 'ℹ️', label: '关于',     component: SettingsAboutTab },
];

const activeTab = ref<'model' | 'agent' | 'permission' | 'appearance' | 'memory' | 'data' | 'shortcuts' | 'about'>('model');
const activeComponent = computed(() => tabs.find((t) => t.id === activeTab.value)?.component);

const saving = ref(false);
const saveStatus = ref<"" | "success" | "error">("");

/** 保存：先写 localStorage 兜底，再同步到后端；成功后 800ms 自动关闭。 */
async function handleSave() {
  saving.value = true;
  saveStatus.value = "";
  try {
    localStorage.setItem("aitool-config", JSON.stringify(settingsStore.settings));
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
}

.settings-panel {
  /* 跟截图 3 那样：宽 720-820，中等高；不让弹窗上下铺满 */
  width: min(820px, 86vw);
  height: min(640px, 80vh);
  background: var(--bg-primary);
  border: 1px solid var(--border);
  border-radius: 12px;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  box-shadow: 0 16px 48px rgba(0, 0, 0, 0.4);
}

.sp-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 14px 20px;
  border-bottom: 1px solid var(--border);
  flex-shrink: 0;
}
.sp-header h3 {
  font-size: 16px;
  font-weight: 600;
  margin: 0;
}
.sp-close {
  background: none;
  border: 1px solid var(--border);
  color: var(--text-muted);
  width: 28px;
  height: 28px;
  border-radius: 6px;
  cursor: pointer;
  font-size: 18px;
  line-height: 1;
  display: flex;
  align-items: center;
  justify-content: center;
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

/* 左侧菜单 */
.sp-nav {
  width: 200px;
  flex-shrink: 0;
  padding: 12px 10px;
  border-right: 1px solid var(--border);
  background: var(--bg-secondary, var(--bg-primary));
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.sp-nav-item {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 9px 12px;
  border-radius: 6px;
  background: transparent;
  border: none;
  color: var(--text-secondary);
  font-size: 14px;
  cursor: pointer;
  text-align: left;
  transition: background 0.15s, color 0.15s;
}
.sp-nav-item:hover { background: var(--bg-input); color: var(--text-primary); }
.sp-nav-item.active {
  background: rgba(64, 158, 255, 0.12);
  color: var(--accent);
  font-weight: 500;
}
.sp-nav-icon { width: 18px; text-align: center; font-size: 15px; }

/* 右侧内容 */
.sp-content {
  flex: 1;
  padding: 20px 24px;
  overflow-y: auto;
  min-width: 0;
}

/* footer */
.sp-footer {
  padding: 12px 20px;
  border-top: 1px solid var(--border);
  display: flex;
  justify-content: flex-end;
  align-items: center;
  gap: 12px;
  flex-shrink: 0;
}
.sp-save-status { font-size: 13px; font-weight: 500; }
.sp-save-status.success { color: var(--success); }
.sp-save-status.error { color: var(--danger); }
.sp-save-btn {
  background: var(--accent);
  color: var(--bg-tertiary);
  border: none;
  padding: 8px 24px;
  border-radius: var(--radius);
  font-size: 14px;
  font-weight: 600;
  cursor: pointer;
  transition: background var(--transition);
}
.sp-save-btn:hover:not(:disabled) { background: var(--accent-hover); }
.sp-save-btn:disabled { opacity: 0.6; cursor: not-allowed; }
</style>
