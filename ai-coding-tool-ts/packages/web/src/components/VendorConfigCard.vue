<template>
  <SettingCard class="vendor-card" :class="{ 'is-active': isActive }">
    <template #header>
      <div class="vc-head">
        <!-- #54：原生 radio → element-plus el-radio（单向受控：选中态由 activeProviderId 驱动） -->
        <el-radio
          class="vc-active"
          :class="{ on: isActive }"
          :model-value="activeProviderId"
          :value="provider.id"
          @change="selectVendor(provider.id)"
        >
          <span class="vc-active-text">当前使用</span>
        </el-radio>
        <span class="vc-name">{{ provider.name }}</span>
        <span v-if="isBuiltin(provider.id)" class="vc-badge">内置</span>
        <button
          v-else
          type="button"
          class="vc-del"
          title="删除该自定义厂商"
          @click="emit('remove', provider.id)"
        >✕</button>
      </div>
    </template>

    <SettingRow title="名称" desc="该厂商在界面中的展示名">
      <input
        class="modern-input"
        :value="provider.name"
        @input="(e) => updateField(provider.id, 'name', (e.target as HTMLInputElement).value)"
        placeholder="厂商名称"
      />
    </SettingRow>

    <!-- #128：本地 Ollama 无需 API Key——隐藏输入行，显示说明（Key 状态徽标同步显示「本地服务」） -->
    <SettingRow v-if="!isOllama" title="API Key" desc="厂商访问密钥（本地存储，不上传）">
      <input
        type="password"
        class="modern-input mono"
        :value="provider.apiKey || ''"
        @input="(e) => updateField(provider.id, 'apiKey', (e.target as HTMLInputElement).value)"
        :placeholder="provider.keyConfigured ? '已配置（留空保持不变）' : '输入 API Key'"
      />
    </SettingRow>
    <SettingRow v-else title="API Key" desc="本地 Ollama 服务无需 API Key">
      <span class="vc-nokey">本地服务 · 无需配置 Key</span>
    </SettingRow>

    <SettingRow title="Base URL" desc="API 端点地址，通常无需修改">
      <input
        class="modern-input mono"
        :value="provider.baseURL || ''"
        @input="(e) => updateField(provider.id, 'baseURL', (e.target as HTMLInputElement).value)"
        placeholder="API 端点地址"
      />
    </SettingRow>

    <SettingRow title="模型" desc="该厂商下的具体模型（首次需拉取列表）">
      <div class="vc-model-row">
        <el-select
          v-if="!loadingModelsOf(provider.id) && modelOptionsOf(provider).length"
          class="modern-el-select"
          :model-value="provider.model"
          filterable
          allow-create
          default-first-option
          placeholder="搜索 / 选择模型"
          @update:model-value="(v) => updateField(provider.id, 'model', String(v))"
        >
          <el-option v-for="m in modelOptionsOf(provider)" :key="m.id" :label="m.name" :value="m.id" />
        </el-select>
        <span v-else-if="loadingModelsOf(provider.id)" class="model-loading">正在拉取模型列表…</span>
        <span v-else class="model-empty">暂无可用模型，请检查 API Key / Base URL</span>
        <button
          type="button"
          class="vc-refresh"
          title="刷新模型列表"
          :disabled="loadingModelsOf(provider.id)"
          @click="settingsStore.fetchModels(provider.id)"
        >↻</button>
      </div>
    </SettingRow>

    <SettingRow title="上下文窗口" desc="决定进度条分母与裁剪预算；支持档位切换或手动覆盖">
      <div class="vc-ctx-row">
        <span class="vc-ctx-effective">有效窗口 {{ formatTokens(effectiveWindowOf(provider)) }}</span>
        <el-select
          v-if="contextTiersOf(provider.model).length > 1"
          class="modern-el-select vc-ctx-tier"
          :model-value="provider.contextWindowTier ?? 0"
          @update:model-value="(v) => updateField(provider.id, 'contextWindowTier', String(v))"
        >
          <el-option
            v-for="(t, i) in contextTiersOf(provider.model)"
            :key="i"
            :label="formatTokens(t)"
            :value="i"
          />
        </el-select>
        <input
          class="modern-input vc-ctx-override"
          type="number"
          min="0"
          step="1000"
          :value="provider.contextWindowOverride ?? ''"
          placeholder="手动覆盖"
          @input="(e) => updateField(provider.id, 'contextWindowOverride', (e.target as HTMLInputElement).value)"
        />
      </div>
    </SettingRow>
  </SettingCard>
</template>

<script setup lang="ts">
import { computed } from "vue";
import { useSettingsStore } from "../stores/settings";
import type { ProviderConfig } from "../stores/settings";
import SettingCard from "./SettingCard.vue";
import SettingRow from "./SettingRow.vue";
import { formatTokens, getContextTiers, resolveContextWindow } from "../config/modelCatalog";

/**
 * VendorConfigCard —— 单个厂商的完整配置卡（#128 从 SettingsModelTab 抽出）。
 *
 * 抽取动机：厂商卡需要同时出现在两种视图（#128）——
 *  · 列表模式：概览条目点击后展开的本卡；
 *  · 卡片模式：网格中并列的全部卡片；
 * 一份实现两处复用，避免两套卡片配置逻辑漂移。
 *
 * #128：本地 Ollama 无需 API Key（id 含 ollama 或 baseURL 为本地 11434 端口）。
 */
const props = defineProps<{
  provider: ProviderConfig;
}>();

const emit = defineEmits<{
  remove: [id: string];
}>();

const settingsStore = useSettingsStore();

/** 出厂内置厂商（不可删除） */
const BUILTIN_IDS = new Set(["deepseek", "qwen", "ollama-qwen", "zhipu"]);
function isBuiltin(id: string): boolean {
  return BUILTIN_IDS.has(id);
}

/** #128：本地 Ollama 判定——id 含 ollama（内置 ollama-qwen / 自定义 ollama-*）或走本地 11434 端口 */
const isOllama = computed(() => {
  const p = props.provider;
  return p.id.toLowerCase().includes("ollama") || (p.baseURL || "").includes("11434");
});

const isActive = computed(() => settingsStore.settings.activeProvider === props.provider.id);
const activeProviderId = computed(() => settingsStore.settings.activeProvider || "");

/** 单选「当前使用」：切换对话实际调用的厂商并落盘（下次打开即默认） */
function selectVendor(id: string) {
  settingsStore.setActiveProvider(id);
  settingsStore.saveToServer();
}

/** 某厂商的模型下拉项：有拉取缓存用缓存，否则回退到手写 model（保证不空） */
function modelOptionsOf(p: ProviderConfig): Array<{ id: string; name: string }> {
  if (p.models && p.models.length > 0) return p.models;
  return p.model ? [{ id: p.model, name: `${p.model}（默认）` }] : [];
}

function loadingModelsOf(id: string): boolean {
  return settingsStore.isModelLoading(id);
}

/** 局部更新某厂商字段并即时落盘 */
function updateField(
  id: string,
  field: "name" | "apiKey" | "baseURL" | "model" | "contextWindowTier" | "contextWindowOverride",
  value: string
) {
  const patch: Partial<ProviderConfig> = {};
  if (field === "name") patch.name = value;
  else if (field === "apiKey") patch.apiKey = value;
  else if (field === "baseURL") patch.baseURL = value;
  else if (field === "model") patch.model = value;
  else if (field === "contextWindowTier") patch.contextWindowTier = value === "" ? undefined : Number(value);
  else if (field === "contextWindowOverride")
    patch.contextWindowOverride = value === "" ? undefined : Number(value);
  settingsStore.updateProvider(id, patch);
  settingsStore.saveToServer();
}

/** 某模型支持的上下文窗口档位（无则空数组，UI 据此决定是否显示档位下拉） */
function contextTiersOf(model: string): number[] {
  return getContextTiers(model) || [];
}

/** 当前厂商的有效上下文窗口（token）：手动覆盖 > 档位 > 运行期获取 > 目录默认 */
function effectiveWindowOf(p: ProviderConfig): number {
  return resolveContextWindow(p.model, {
    override: p.contextWindowOverride,
    tier: p.contextWindowTier,
  });
}
</script>

<style scoped>
.vendor-card {
  transition: border-color 0.15s, box-shadow 0.15s;
}
.vendor-card.is-active {
  border-color: var(--accent);
}

.vc-head {
  display: flex;
  align-items: center;
  gap: 10px;
}
.vc-active-text {
  font-size: 12px;
}
.vc-name {
  font-weight: 600;
  color: var(--text-primary);
}
.vc-badge {
  font-size: 11px;
  padding: 2px 8px;
  border-radius: 999px;
  background: var(--bg-input);
  color: var(--text-muted);
}
.vc-del {
  margin-left: auto;
  width: 22px;
  height: 22px;
  border: none;
  background: transparent;
  color: var(--text-muted);
  cursor: pointer;
  border-radius: 6px;
  font-size: 12px;
}
.vc-del:hover {
  background: rgba(229, 85, 85, 0.12);
  color: #e55;
}

/* #128：Ollama 免 Key 说明 */
.vc-nokey {
  font-size: 12.5px;
  color: var(--text-muted);
}

/* 表单控件：占满所在行宽度（厂商卡内字段为左标签+右控件，输入框自适应剩余宽度），
   长 URL / 长模型名可完整展示、不再被截断。 */
.modern-input {
  width: 100%;
  min-width: 0;
  height: 38px;
  padding: 0 12px;
  background: var(--bg-input);
  border: 1px solid var(--border);
  border-radius: 8px;
  color: var(--text-primary);
  font-size: 13.5px;
  outline: none;
  transition: border-color 0.15s, box-shadow 0.15s;
  font-family: var(--font-sans);
}
.modern-input:focus {
  border-color: var(--accent);
  box-shadow: 0 0 0 2px rgba(var(--accent-rgb), 0.15);
}
/* URL / 密钥等机器串用等宽字体，更易读、更整齐 */
.modern-input.mono {
  font-family: var(--font-mono);
  font-size: 12.5px;
  letter-spacing: -0.2px;
}

/* 模型下拉：Element Plus el-select（filterable 支持关键字搜索过滤） */
.modern-el-select {
  width: 100%;
}
.modern-el-select :deep(.el-select__wrapper) {
  min-height: 38px;
}

/* 厂商卡内字段恢复为「左标签 + 右控件」单行布局：控件占满剩余宽度（长 URL 不再被截断），
   描述行隐藏以压缩纵向高度（用途已由 placeholder 提示），较堆叠布局更紧凑。 */
.vendor-card :deep(.setting-row) {
  padding: 10px 20px;
}
.vendor-card :deep(.sr-info) {
  flex: 0 0 116px;
  min-width: 0;
  gap: 2px;
}
.vendor-card :deep(.sr-desc) {
  display: none;
}
.vendor-card :deep(.sr-title) {
  font-size: 13.5px;
  font-weight: 600;
}
.vendor-card :deep(.sr-control) {
  flex: 1 1 auto;
  width: auto;
  min-width: 0;
  justify-content: flex-start;
}

/* 模型行：下拉 + 刷新（下拉自适应占满剩余宽度，刷新按钮保持方形） */
.vc-model-row {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  min-width: 0;
}
.vc-model-row .modern-el-select {
  flex: 1 1 auto;
  width: auto;
  min-width: 0;
}
.vc-refresh {
  width: 38px;
  height: 38px;
  flex-shrink: 0;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--bg-input);
  color: var(--text-secondary);
  font-size: 16px;
  cursor: pointer;
  transition: border-color 0.15s, color 0.15s;
}
.vc-refresh:hover:not(:disabled) {
  border-color: var(--accent);
  color: var(--accent);
}
.vc-refresh:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

/* 上下文窗口行：有效窗口文案 + 档位下拉 + 手动覆盖 */
.vc-ctx-row {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  min-width: 0;
}
.vc-ctx-effective {
  font-size: 12px;
  color: var(--text-muted);
  white-space: nowrap;
  flex-shrink: 0;
}
.vc-ctx-tier {
  width: 110px;
  flex-shrink: 0;
}
.vc-ctx-override {
  flex: 1 1 auto;
  min-width: 0;
  height: 32px;
}
</style>
