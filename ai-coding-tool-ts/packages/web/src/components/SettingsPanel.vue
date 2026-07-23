<template>
  <div class="settings-overlay" @click.self="$emit('close')">
    <div class="settings-panel">
      <div class="sp-header">
        <h3>设置</h3>
        <button class="sp-close" @click="$emit('close')">X</button>
      </div>
      <div class="sp-body">
        <section class="sp-section">
          <h4 class="sp-section-title">模型配置</h4>
          <div class="sp-field">
            <label>当前模型</label>
            <select v-model="activeProviderId" @change="handleProviderChange">
              <option
                v-for="p in settingsStore.settings.providers"
                :key="p.id"
                :value="p.id"
              >
                {{ p.name }} ({{ p.model }})
              </option>
            </select>
          </div>
          <div class="sp-field">
            <label>API Key</label>
            <input
              type="password"
              :value="currentProvider?.apiKey || ''"
              @input="handleApiKeyChange"
              placeholder="输入 API Key"
            />
          </div>
          <div class="sp-field">
            <label>Base URL</label>
            <input
              :value="currentProvider?.baseURL || ''"
              @input="handleBaseURLChange"
              placeholder="API 端点地址"
            />
          </div>
        </section>
        <section class="sp-section">
          <h4 class="sp-section-title">Agent 配置</h4>
          <div class="sp-field">
            <label>最大对话轮数</label>
            <input
              type="number"
              :value="settingsStore.settings.maxTurns"
              @input="handleMaxTurnsChange"
              min="5"
              max="100"
            />
          </div>
          <div class="sp-field">
            <label>工具超时 (秒)</label>
            <input
              type="number"
              :value="settingsStore.settings.toolTimeout"
              @input="handleToolTimeoutChange"
              min="30"
              max="600"
            />
          </div>
        </section>
        <!-- 问题4/§4.4：权限预设档位 -->
        <section class="sp-section">
          <h4 class="sp-section-title">权限预设</h4>
          <div class="sp-field">
            <label>执行确认档位</label>
            <select v-model="permissionPreset" @change="handlePresetChange">
              <option value="autonomous">完全授权（只中断硬底线）</option>
              <option value="balanced">常用授权（默认，删/推/重置需确认）</option>
              <option value="cautious">保守模式（中危以上需确认）</option>
              <option value="strict">全部确认（每个工具都问）</option>
            </select>
          </div>
          <div class="sp-preset-hint">
            <span v-if="permissionPreset === 'autonomous'">⚠️ 完全授权：仅 rm -rf / 改 SSH key / push 到 main 等硬底线操作会中断，其余自动执行。请确认风险。</span>
            <span v-else-if="permissionPreset === 'balanced'">读写/搜索/创建自动；删除/推送/重启需确认。</span>
            <span v-else-if="permissionPreset === 'cautious'">所有中危写操作 + 危险操作需确认。</span>
            <span v-else>每个工具调用都需要你手动确认。</span>
          </div>
        </section>
        <section class="sp-section">
          <h4 class="sp-section-title">外观</h4>
          <div class="sp-field">
            <label>字体大小</label>
            <input
              type="number"
              :value="settingsStore.settings.fontSize"
              @input="handleFontSizeChange"
              min="12"
              max="20"
            />
          </div>
        </section>
        <section class="sp-section">
          <h4 class="sp-section-title">用户记忆（问题6/§4.6）</h4>
          <MemoryPanel />
        </section>
      </div>
      <div class="sp-footer">
        <span v-if="saveStatus === 'success'" class="sp-save-status success">设置已保存</span>
        <span v-if="saveStatus === 'error'" class="sp-save-status error">保存失败，请重试</span>
        <button class="sp-save-btn" @click="handleSave" :disabled="saving">
          {{ saving ? '保存中...' : '保存设置' }}
        </button>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed } from "vue";
import { useSettingsStore } from "../stores/settings";
import MemoryPanel from "./MemoryPanel.vue";

/**
 * SettingsPanel —— 设置弹窗。
 * 职责：编辑模型配置（当前模型 / API Key / Base URL）、Agent 配置（最大对话轮数 / 工具超时）
 * 与外观（字体大小），并持久化到 localStorage 与后端（settingsStore.saveToServer）。
 */
const emit = defineEmits<{ close: [] }>();

const settingsStore = useSettingsStore();

const activeProviderId = ref(settingsStore.settings.activeProvider);
const saving = ref(false);
const saveStatus = ref<"" | "success" | "error">("");
// 问题4/§4.4：权限预设档位
const permissionPreset = ref(settingsStore.settings.permissionPreset || 'balanced');

/** 切换权限档位：同步更新 execution.autoConfirm 组合（后端据此构建 AutoConfirmGate） */
function handlePresetChange() {
  settingsStore.settings.permissionPreset = permissionPreset.value;
  // 映射预设到 autoConfirm 组合
  switch (permissionPreset.value) {
    case 'autonomous':
      settingsStore.settings.execution.autoConfirmSafe = true;
      settingsStore.settings.execution.autoConfirmDestructive = true; // 硬底线由 AutoConfirmGate 拦截
      settingsStore.settings.execution.complexityThreshold = 10;
      break;
    case 'balanced':
      settingsStore.settings.execution.autoConfirmSafe = true;
      settingsStore.settings.execution.autoConfirmDestructive = false;
      settingsStore.settings.execution.complexityThreshold = 5;
      break;
    case 'cautious':
      settingsStore.settings.execution.autoConfirmSafe = false;
      settingsStore.settings.execution.autoConfirmDestructive = false;
      settingsStore.settings.execution.complexityThreshold = 1;
      break;
    case 'strict':
      settingsStore.settings.execution.autoConfirmSafe = false;
      settingsStore.settings.execution.autoConfirmDestructive = false;
      settingsStore.settings.execution.complexityThreshold = 0;
      break;
  }
}

/** 当前选中的 Provider 配置对象。 */
const currentProvider = computed(() =>
  settingsStore.settings.providers.find((p) => p.id === activeProviderId.value)
);

/** 切换当前模型 Provider。 */
function handleProviderChange() {
  settingsStore.setActiveProvider(activeProviderId.value);
}

/** 修改 API Key：更新到当前 Provider。 */
function handleApiKeyChange(e: Event) {
  const target = e.target as HTMLInputElement;
  const provider = currentProvider.value;
  if (provider) {
    settingsStore.updateProvider(provider.id, { apiKey: target.value });
  }
}

/** 修改 Base URL：更新到当前 Provider。 */
function handleBaseURLChange(e: Event) {
  const target = e.target as HTMLInputElement;
  const provider = currentProvider.value;
  if (provider) {
    settingsStore.updateProvider(provider.id, { baseURL: target.value });
  }
}

/** 修改最大对话轮数（解析失败回退默认 30）。 */
function handleMaxTurnsChange(e: Event) {
  const target = e.target as HTMLInputElement;
  settingsStore.updateSettings({ maxTurns: parseInt(target.value) || 30 });
}

/** 修改工具超时秒数（解析失败回退默认 120）。 */
function handleToolTimeoutChange(e: Event) {
  const target = e.target as HTMLInputElement;
  settingsStore.updateSettings({ toolTimeout: parseInt(target.value) || 120 });
}

/** 修改字体大小（解析失败回退默认 14）。 */
function handleFontSizeChange(e: Event) {
  const target = e.target as HTMLInputElement;
  settingsStore.updateSettings({ fontSize: parseInt(target.value) || 14 });
}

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
  width: 480px;
  max-height: 80vh;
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
  padding: 16px 20px;
  border-bottom: 1px solid var(--border);
}

.sp-header h3 {
  font-size: 16px;
  font-weight: 600;
}

.sp-close {
  background: none;
  border: 1px solid var(--border);
  color: var(--text-muted);
  width: 28px;
  height: 28px;
  border-radius: 6px;
  cursor: pointer;
  font-size: 14px;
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
  overflow-y: auto;
  padding: 16px 20px;
}

.sp-section {
  margin-bottom: 20px;
}

.sp-section-title {
  font-size: 13px;
  font-weight: 600;
  color: var(--text-muted);
  text-transform: uppercase;
  letter-spacing: 0.5px;
  margin-bottom: 12px;
}

.sp-field {
  margin-bottom: 12px;
}

.sp-field label {
  display: block;
  font-size: 13px;
  color: var(--text-secondary);
  margin-bottom: 4px;
}

.sp-field input,
.sp-field select {
  width: 100%;
  padding: 8px 12px;
  background: var(--bg-input);
  border: 1px solid var(--border);
  border-radius: var(--radius);
  color: var(--text-primary);
  font-size: 14px;
  outline: none;
  font-family: var(--font-sans);
}

.sp-field input:focus,
.sp-field select:focus {
  border-color: var(--accent);
}

/* 问题4/§4.4：权限预设提示 */
.sp-preset-hint {
  margin-top: 6px;
  font-size: 12px;
  color: var(--text-muted);
  padding: 6px 10px;
  background: var(--bg-input);
  border-radius: var(--radius);
  border-left: 3px solid var(--accent);
}

.sp-footer {
  padding: 12px 20px;
  border-top: 1px solid var(--border);
  display: flex;
  justify-content: flex-end;
  align-items: center;
  gap: 12px;
}

.sp-save-status {
  font-size: 13px;
  font-weight: 500;
}

.sp-save-status.success {
  color: var(--success);
}

.sp-save-status.error {
  color: var(--danger);
}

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

.sp-save-btn:hover:not(:disabled) {
  background: var(--accent-hover);
}

.sp-save-btn:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}
</style>
