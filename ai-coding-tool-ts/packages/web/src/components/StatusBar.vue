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
        <span class="sb-status-label">{{ statusLabel }}</span>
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
      <!-- #220：通知中心（持久化历史）——铃铛+未读角标，点击弹出历史列表，可回看/已读/清空/直达会话 -->
      <el-popover
        placement="bottom-end"
        :width="340"
        trigger="click"
        v-model:visible="notifyVisible"
        @show="onNotifyShow"
      >
        <template #reference>
          <button class="sb-btn sb-notify-btn" title="通知">
            <el-icon><Bell /></el-icon>
            <span
              v-if="notifyStore.unreadCount"
              class="sb-notify-badge"
              :class="{ 'has-error': notifyStore.hasErrorUnread }"
            >{{ notifyStore.unreadCount > 99 ? "99+" : notifyStore.unreadCount }}</span>
          </button>
        </template>
        <div class="sb-notify-panel">
          <div class="sb-notify-head">
            <span>通知</span>
            <span class="sb-notify-actions">
              <button
                class="sb-notify-act"
                :disabled="!notifyStore.unreadCount"
                @click="notifyStore.markAllRead()"
              >全部已读</button>
              <button
                class="sb-notify-act"
                :disabled="!notifyStore.items.length"
                @click="notifyStore.clear()"
              >清空</button>
            </span>
          </div>
          <div v-if="!notifyStore.items.length" class="sb-notify-empty">暂无通知</div>
          <div
            v-for="n in notifyStore.items"
            :key="n.id"
            class="sb-notify-item"
            :class="[`lvl-${n.level}`, { 'is-read': n.read, 'is-clickable': !!n.sessionId }]"
            @click="onNotifyClick(n)"
          >
            <span class="sb-notify-dot" />
            <div class="sb-notify-body">
              <div class="sb-notify-title-row">
                <span class="sb-notify-title">{{ n.title }}</span>
                <span class="sb-notify-time">{{ relTime(n.createdAt) }}</span>
              </div>
              <div v-if="n.body" class="sb-notify-desc">{{ n.body }}</div>
            </div>
            <button
              class="sb-notify-del"
              title="删除此通知"
              @click.stop="notifyStore.remove(n.id)"
            >×</button>
          </div>
        </div>
      </el-popover>
      <button class="sb-btn" @click="settingsStore.toggleTheme()" :title="themeBtnTitle">
        {{ themeBtnIcon }}
      </button>
      <button class="sb-btn" @click="settingsStore.toggleSettings" title="设置">
        #
      </button>
      <!-- 文档站点入口：随 dev:web 一并启动的 VitePress（http://localhost:5173），新标签页打开 -->
      <a v-if="!narrowUi" class="sb-btn" :href="DOCS_URL" target="_blank" rel="noopener" title="打开文档站点（VitePress）">📚</a>
      <span v-if="!narrowUi" class="sb-item">v0.1.0</span>
      <!-- #124：窄屏收纳——低频项（文档/版本）移入「更多」弹出 -->
      <el-popover v-if="narrowUi" placement="bottom-end" :width="230" trigger="click">
        <template #reference>
          <button class="sb-btn" title="更多">⋯</button>
        </template>
        <div class="sb-more-panel">
          <a class="sb-more-row sb-more-link" :href="DOCS_URL" target="_blank" rel="noopener">
            <span>📚 文档站点</span>
            <span class="sb-more-sub">VitePress</span>
          </a>
          <div class="sb-more-row">
            <span class="sb-more-label">版本</span>
            <span class="sb-more-sub">v0.1.0</span>
          </div>
        </div>
      </el-popover>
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
import { computed, ref, watch, onMounted, onScopeDispose } from "vue";
import { useSettingsStore } from "../stores/settings";
import { useAgent } from "../composables/useAgent";
import { Loading, Bell } from "@element-plus/icons-vue";
import { DOCS_URL } from "../config/brand";
import { useNotificationsStore } from "../stores/notifications";
import type { NotificationItem } from "../api/notifications";

/**
 * 顶部状态栏 — 展示 Agent 状态、当前厂商·模型（只读状态），
 * 以及主题/设置入口；可选地在左右两端提供面板收起/展开按钮（V3 三栏布局用）。
 * 模型切换统一在底部输入卡的 ModelSelector 完成（此处只读，避免两处可改同一值）。
 *
 * Agent 状态三态：error（红，hover 显示详情）/ running（蓝，转圈）/ ready（绿）。
 *
 * props：
 * - showPanelToggles?: boolean 是否渲染左右面板收起/展开按钮（V3 三栏布局传入）。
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
// #220：通知中心数据源改为持久化 store（任务终态结果落库 + OS 弹窗），铃铛回看历史、点击直达会话
const notifyStore = useNotificationsStore();
const notifyVisible = ref(false);
onMounted(() => void notifyStore.load());

/** 弹出时刷新一次历史（跨标签/后台记录的未读数以服务端为准）。 */
function onNotifyShow() {
  void notifyStore.load();
}

/** 点击一条通知：标记已读 + 收起弹层 + 直达对应会话。 */
function onNotifyClick(n: NotificationItem) {
  void notifyStore.markRead(n.id);
  notifyVisible.value = false;
  if (n.sessionId) {
    void import("../stores/session").then(({ useSessionStore }) =>
      useSessionStore().switchSession(n.sessionId)
    );
  }
}

/** 相对时间：刚刚 / N分钟前 / N小时前 / N天前 / M-D。 */
function relTime(iso: string): string {
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return "";
  const diff = Date.now() - t;
  const min = 60_000, hour = 3_600_000, day = 86_400_000;
  if (diff < min) return "刚刚";
  if (diff < hour) return `${Math.floor(diff / min)}分钟前`;
  if (diff < day) return `${Math.floor(diff / hour)}小时前`;
  if (diff < 7 * day) return `${Math.floor(diff / day)}天前`;
  const d = new Date(t);
  return `${d.getMonth() + 1}-${d.getDate()}`;
}

// #124：窄屏收纳——视口 ≤1280px 时，右簇低频项（文档/版本号）
// 收进「更多」弹出菜单；高频操作（铃铛/主题/设置/面板开关）始终保留。
const narrowUi = ref(false);
{
  const mql = window.matchMedia?.("(max-width: 1280px)");
  if (mql) {
    const syncNarrow = () => { narrowUi.value = mql.matches; };
    syncNarrow();
    if (typeof mql.addEventListener === "function") {
      mql.addEventListener("change", syncNarrow);
      onScopeDispose(() => mql.removeEventListener("change", syncNarrow));
    } else if (typeof (mql as any).addListener === "function") {
      (mql as any).addListener(syncNarrow);
      onScopeDispose(() => (mql as any).removeListener(syncNarrow));
    }
  }
}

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

// === 主题 ===

/** 实际生效主题（system 时按系统偏好解析） */
const effectiveTheme = computed(() => {
  if (settingsStore.settings.theme !== "system") return settingsStore.settings.theme;
  return window.matchMedia?.("(prefers-color-scheme: dark)").matches ? "dark" : "light";
});
const themeBtnIcon = computed(() => effectiveTheme.value === "dark" ? "\u2600" : "\u263D");
const themeBtnTitle = computed(() => effectiveTheme.value === "dark" ? "切换亮色主题" : "切换暗色主题");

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
  flex-shrink: 0;
}

/* #124：左簇允许收缩（模型名/厂商名省略），为右簇按钮让位 */
.sb-left {
  min-width: 0;
}
.sb-model-group {
  min-width: 0;
}

.sb-item {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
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
  flex-shrink: 0;
  min-width: 24px;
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

/* #220：铃铛按钮 + 未读角标（有未读失败级通知时红色高亮） */
.sb-notify-btn {
  position: relative;
}
.sb-notify-badge {
  position: absolute;
  top: -5px;
  right: -5px;
  min-width: 14px;
  height: 14px;
  padding: 0 3px;
  border-radius: 7px;
  background: var(--accent);
  color: #16161e;
  font-size: 9px;
  font-weight: 700;
  line-height: 14px;
  text-align: center;
  pointer-events: none;
}
.sb-notify-badge.has-error {
  background: var(--danger);
  color: #fff;
}
/* 弹出列表（el-popover 内容带本组件 scoped data 属性，scoped 样式可命中） */
.sb-notify-panel {
  max-height: 360px;
  overflow-y: auto;
}
.sb-notify-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-weight: 600;
  font-size: 12px;
  color: var(--text-primary);
  margin-bottom: 8px;
}
.sb-notify-actions {
  display: flex;
  gap: 6px;
}
.sb-notify-act {
  background: none;
  border: none;
  color: var(--accent);
  font-size: 11px;
  cursor: pointer;
  padding: 0 2px;
}
.sb-notify-act:hover {
  text-decoration: underline;
}
.sb-notify-act:disabled {
  color: var(--text-muted);
  opacity: 0.5;
  cursor: default;
  text-decoration: none;
}
.sb-notify-empty {
  font-size: 12px;
  color: var(--text-muted);
  padding: 8px 0;
  text-align: center;
}
.sb-notify-item {
  display: flex;
  gap: 8px;
  padding: 8px 10px;
  border: 1px solid var(--border);
  border-radius: 6px;
  background: var(--bg-secondary);
  margin-bottom: 8px;
}
.sb-notify-item:last-child {
  margin-bottom: 0;
}
.sb-notify-item.is-clickable {
  cursor: pointer;
}
.sb-notify-item.is-clickable:hover {
  border-color: var(--accent);
  background: var(--bg-input);
}
.sb-notify-item.is-read {
  opacity: 0.6;
}
.sb-notify-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  margin-top: 4px;
  flex-shrink: 0;
  background: var(--accent);
}
.sb-notify-item.lvl-success .sb-notify-dot { background: var(--success); }
.sb-notify-item.lvl-warn .sb-notify-dot { background: var(--warning); }
.sb-notify-item.lvl-error .sb-notify-dot { background: var(--danger); }
.sb-notify-body {
  flex: 1;
  min-width: 0;
}
.sb-notify-title-row {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
}
.sb-notify-title {
  font-size: 12px;
  color: var(--text-primary);
  font-weight: 500;
}
.sb-notify-time {
  font-size: 10px;
  color: var(--text-muted);
  flex-shrink: 0;
}
.sb-notify-desc {
  font-size: 11px;
  color: var(--text-muted);
  margin-top: 2px;
  word-break: break-word;
}
.sb-notify-del {
  background: none;
  border: none;
  color: var(--text-muted);
  cursor: pointer;
  font-size: 15px;
  line-height: 1;
  padding: 0 2px;
  flex-shrink: 0;
  align-self: flex-start;
  opacity: 0;
  transition: opacity 0.15s;
}
.sb-notify-item:hover .sb-notify-del {
  opacity: 1;
}
.sb-notify-del:hover {
  color: var(--danger);
}

/* #124：「更多」弹出面板（窄屏收纳低频项） */
.sb-more-panel {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.sb-more-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  font-size: 12px;
  color: var(--text-secondary);
  padding: 4px 2px;
}
.sb-more-label {
  color: var(--text-muted);
}
.sb-more-link {
  text-decoration: none;
  cursor: pointer;
  transition: color 0.15s;
}
.sb-more-link:hover {
  color: var(--accent);
}
.sb-more-sub {
  font-size: 11px;
  color: var(--text-muted);
}

/* #124：窄屏压缩——间距收窄、模型名/厂商名省略、状态只留圆点（title 仍在） */
@media (max-width: 1280px) {
  .status-bar {
    padding: 6px 10px;
  }
  .sb-left,
  .sb-right {
    gap: 10px;
  }
  .sb-status-label {
    display: none;
  }
  .sb-model-name {
    max-width: 140px;
  }
  .sb-provider-name {
    max-width: 100px;
    overflow: hidden;
    text-overflow: ellipsis;
  }
}
@media (max-width: 1000px) {
  .sb-provider-name {
    display: none;
  }
  .sb-sep {
    display: none;
  }
}
</style>
