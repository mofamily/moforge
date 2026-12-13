<template>
  <div class="settings-overlay" @click.self="requestClose">
    <div class="settings-panel" :class="{ 'is-maximized': isMaximized }" role="dialog" aria-modal="true" aria-labelledby="settings-title">
      <header class="sp-header">
        <h3 id="settings-title">设置</h3>
        <div class="sp-header-actions">
          <button class="sp-maximize" @click="isMaximized = !isMaximized" :aria-label="isMaximized ? '还原' : '最大化'" :title="isMaximized ? '还原' : '最大化'">
            <el-icon><CopyDocument v-if="isMaximized" /><FullScreen v-else /></el-icon>
          </button>
          <button class="sp-close" @click="requestClose" aria-label="关闭">
            <el-icon><Close /></el-icon>
          </button>
        </div>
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
        <main class="sp-content" :class="{ 'no-scroll': activeTab === 'model' }">
          <component :is="activeComponent" />
        </main>
      </div>

      <footer class="sp-footer">
        <div class="sp-footer-left">
          <span v-if="saveStatus === 'success'" class="sp-save-status success">
            <el-icon><Check /></el-icon> 设置已保存
          </span>
          <span v-else-if="saveStatus === 'error'" class="sp-save-status error">
            <el-icon><Warning /></el-icon> 保存失败，请重试
          </span>
          <span v-else-if="settingsStore.isDirty" class="sp-save-status dirty">
            <el-icon><Warning /></el-icon> {{ settingsStore.dirtyCount }} 项待保存
          </span>
          <span v-else class="sp-footer-hint">「即时生效」项已自动保存；「保存后生效」项修改后需点保存</span>
        </div>
        <button
          class="sp-save-btn"
          :class="{ dirty: settingsStore.isDirty }"
          :disabled="saving || !settingsStore.isDirty"
          @click="handleSave"
        >
          <span v-if="saving" class="sp-save-spin"><el-icon class="is-loading"><Loading /></el-icon></span>
          {{ saving ? '保存中…' : '保存设置' }}
        </button>
      </footer>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, shallowRef, markRaw, onMounted } from "vue";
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
  Timer,
  MagicStick,
  InfoFilled,
  Grid,
  Search,
  Platform,
  FullScreen,
  CopyDocument,
} from "@element-plus/icons-vue";
import { useSettingsStore } from "../stores/settings";

/** #1210：设置弹窗最大化切换——最大化后内部 flex 布局自适应铺满 */
const isMaximized = ref(false);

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
import SettingsDesktopTab from "./SettingsDesktopTab.vue";
import SettingsAutonomyTab from "./SettingsAutonomyTab.vue";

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
  { id: 'autonomy',    icon: markRaw(Timer),      label: '自主运行' },
  { id: 'capability',  icon: markRaw(Grid),       label: '能力' },
  { id: 'permission',  icon: markRaw(Key),         label: '权限' },
  { id: 'memory',      icon: markRaw(Cloudy),     label: '记忆' },
  { id: 'semantic',   icon: markRaw(Search),     label: '语义检索' },
  { id: 'data',        icon: markRaw(Monitor),    label: '数据' },
  { id: 'about',       icon: markRaw(InfoFilled),  label: '关于' },
] as const;

// 「桌面」Tab 仅桌面端渲染（桌宠/目录对话框/系统通知都是桌面壳能力，浏览器版没有意义）
const isDesktop = Boolean(window.moforgeDesktop);
const visibleTabs = isDesktop
  ? [...tabs, { id: 'desktop' as const, icon: markRaw(Platform), label: '桌面' }]
  : [...tabs];

const groups = [
  { id: 'general', label: '通用', tabs: visibleTabs.filter((t) => ['model', 'appearance', 'shortcuts'].includes(t.id)) },
  { id: 'agent',   label: 'Agent', tabs: visibleTabs.filter((t) => ['agent', 'autonomy', 'capability', 'permission', 'memory', 'semantic'].includes(t.id)) },
  { id: 'system',  label: '系统', tabs: visibleTabs.filter((t) => ['desktop', 'data', 'about'].includes(t.id)) },
];

const components: Record<string, any> = {
  model: markRaw(SettingsModelTab),
  agent: markRaw(SettingsAgentTab),
  autonomy: markRaw(SettingsAutonomyTab),
  capability: markRaw(SettingsCapabilityTab),
  permission: markRaw(SettingsPermissionTab),
  appearance: markRaw(SettingsAppearanceTab),
  memory: markRaw(SettingsMemoryTab),
  data: markRaw(SettingsDataTab),
  shortcuts: markRaw(SettingsShortcutsTab),
  about: markRaw(SettingsAboutTab),
  desktop: markRaw(SettingsDesktopTab),
  semantic: markRaw(SettingsSemanticTab),
};

const activeTab = ref<typeof tabs[number]['id']>('model');
const activeComponent = computed(() => components[activeTab.value]);

const saving = ref(false);
const saveStatus = ref<"" | "success" | "error">("");

// #74/#221：面板由父级 v-if="isOpen" 挂载，挂载时 isOpen 已为 true——非 immediate 的 watch(isOpen)
// 永不触发，故「待跳转 tab」与「草稿基线」都在 onMounted 处理（每次打开都是全新挂载）。
onMounted(() => {
  // 消费待跳转 tab（如从「语义检索未启用」提示跳转到 semantic）。
  const t = settingsStore.consumePendingTab();
  if (t && components[t]) activeTab.value = t as typeof activeTab.value;
  // #222：每次打开设置都重读磁盘实时配置（loadFromServer 刷新已提交层），再落草稿基线。
  // 此前仅 App 启动读一次盘，启动后手改 config.json 再打开设置看不到新值；现「打开即同步」断根。
  // 基线必须在重读之后：否则草稿落在旧值上会误判脏、甚至点保存把旧值覆盖回新值。
  // loadFromServer 内部对失败已兜底（不 throw），故无需再等 initialized。
  void (async () => {
    await settingsStore.loadFromServer();
    settingsStore.initDraft();
    saveStatus.value = "";
  })();
});

/** #221：保存 = 提交草稿（仅 save-mode 键合并回已提交层并落盘，即时项不受影响）；成功后 800ms 自动关闭。 */
async function handleSave() {
  if (!settingsStore.isDirty) return;
  saving.value = true;
  saveStatus.value = "";
  try {
    await settingsStore.commitDraft();
    saveStatus.value = "success";
    setTimeout(() => {
      emit('close');
      saveStatus.value = "";
    }, 800);
  } catch (error) {
    console.error("[settings] 保存失败", error);
    saveStatus.value = "error";
    setTimeout(() => { saveStatus.value = ""; }, 3000);
  } finally {
    saving.value = false;
  }
}

/** #221：关闭统一交给 store.closeSettings（脏确认已下沉到 store，覆盖齿轮等所有关闭路径）。
 *  面板只发出 close 事件，由父级调用 closeSettings；不在此重复确认逻辑，避免双来源。 */
function requestClose() {
  emit('close');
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

.settings-panel.is-maximized {
  width: 100vw;
  height: 100vh;
  max-width: none;
  max-height: none;
  border-radius: 0;
}

.settings-panel {
  width: min(1360px, 96vw);
  height: min(940px, 95vh);
  background: var(--bg-primary);
  border: 1px solid var(--border);
  border-radius: 16px;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  box-shadow: 0 24px 60px rgba(0, 0, 0, 0.45);
}

.sp-header-actions { display: flex; align-items: center; gap: 6px; }
.sp-maximize {
  width: 32px; height: 32px; display: flex; align-items: center; justify-content: center;
  background: transparent; border: none; color: var(--text-muted); border-radius: 8px;
  cursor: pointer; font-size: 15px;
}
.sp-maximize:hover { background: var(--bg-hover, var(--bg-secondary)); color: var(--accent); }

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
.sp-content.no-scroll { overflow: hidden; }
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
.sp-save-status.dirty { color: #9a6700; }
.sp-footer-hint { font-size: 12px; color: var(--text-muted); line-height: 1.4; }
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
/* #221：有未保存改动时按钮高亮（外发光），与禁用态形成明显区分。 */
.sp-save-btn.dirty { box-shadow: 0 0 0 3px rgba(var(--accent-rgb), 0.25); }
.sp-save-spin { display: inline-flex; align-items: center; }
</style>
