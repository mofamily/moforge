<template>
  <div class="model-tab">
    <!-- 顶部：标题 + 新增厂商 -->
    <div class="mt-head">
      <div class="mt-head-text">
        <h4 class="mt-title">模型厂商配置</h4>
        <p class="mt-hint">
          每个厂商一张独立配置卡，全部并列展示、互不干扰。单选某卡上的「当前使用」决定对话实际调用的厂商；
          配置改动即时保存，下次打开自动恢复。
        </p>
      </div>
      <button type="button" class="vendor-add" @click="addVendor">+ 新增厂商</button>
    </div>

    <!-- 厂商配置卡片网格：每厂商一张完整配置卡 -->
    <div class="vendor-grid">
      <SettingCard
        v-for="p in settingsStore.settings.providers"
        :key="p.id"
        class="vendor-card"
        :class="{ 'is-active': p.id === activeProviderId }"
      >
        <template #header>
          <div class="vc-head">
            <label class="vc-active" :class="{ on: p.id === activeProviderId }">
              <input
                type="radio"
                name="active-provider"
                class="vc-radio"
                :checked="p.id === activeProviderId"
                @change="selectVendor(p.id)"
              />
              <span class="vc-active-text">当前使用</span>
            </label>
            <span class="vc-name">{{ p.name }}</span>
            <span v-if="isBuiltin(p.id)" class="vc-badge">内置</span>
            <button
              v-else
              type="button"
              class="vc-del"
              title="删除该自定义厂商"
              @click="removeVendor(p.id)"
            >✕</button>
          </div>
        </template>

        <SettingRow title="名称" desc="该厂商在界面中的展示名">
          <input
            class="modern-input"
            :value="p.name"
            @input="(e) => updateField(p.id, 'name', (e.target as HTMLInputElement).value)"
            placeholder="厂商名称"
          />
        </SettingRow>

        <SettingRow title="API Key" desc="厂商访问密钥（本地存储，不上传）">
          <input
            type="password"
            class="modern-input mono"
            :value="p.apiKey || ''"
            @input="(e) => updateField(p.id, 'apiKey', (e.target as HTMLInputElement).value)"
            placeholder="输入 API Key"
          />
        </SettingRow>

        <SettingRow title="Base URL" desc="API 端点地址，通常无需修改">
          <input
            class="modern-input mono"
            :value="p.baseURL || ''"
            @input="(e) => updateField(p.id, 'baseURL', (e.target as HTMLInputElement).value)"
            placeholder="API 端点地址"
          />
        </SettingRow>

        <SettingRow title="模型" desc="该厂商下的具体模型（首次需拉取列表）">
          <div class="vc-model-row">
            <el-select
              v-if="!loadingModelsOf(p.id) && modelOptionsOf(p).length"
              class="modern-el-select"
              :model-value="p.model"
              filterable
              allow-create
              default-first-option
              placeholder="搜索 / 选择模型"
              @update:model-value="(v) => updateField(p.id, 'model', String(v))"
            >
              <el-option v-for="m in modelOptionsOf(p)" :key="m.id" :label="m.name" :value="m.id" />
            </el-select>
            <span v-else-if="loadingModelsOf(p.id)" class="model-loading">正在拉取模型列表…</span>
            <span v-else class="model-empty">暂无可用模型，请检查 API Key / Base URL</span>
            <button
              type="button"
              class="vc-refresh"
              title="刷新模型列表"
              :disabled="loadingModelsOf(p.id)"
              @click="settingsStore.fetchModels(p.id)"
            >↻</button>
          </div>
        </SettingRow>
      </SettingCard>
    </div>

    <!-- 提供商概览（#42：从「数据」页迁入 —— provider 属模型配置域，放「数据」语义不符） -->
    <SettingCard title="提供商概览" desc="已配置的模型服务及其 Key 状态">
      <div class="provider-list">
        <div v-for="p in settingsStore.settings.providers" :key="p.id" class="provider-item">
          <span class="provider-name">{{ p.name }}</span>
          <span class="provider-url">{{ p.baseURL }}</span>
          <span class="provider-key" :class="{ ready: !!p.apiKey }">
            {{ p.apiKey ? '已配置 Key' : '待配置 Key' }}
          </span>
        </div>
      </div>
    </SettingCard>

    <!-- 说明 -->
    <SettingCard title="说明" desc="关于厂商与模型的关系">
      <div class="model-tip">
        <p>
          <strong>为什么「通义千问」卡里还能选 kimi / MiniMax？</strong>
          阿里云 DashScope 把 kimi、智谱、小米、MiniMax 等第三方模型接到了同一个 OpenAI 兼容 API 上，
          一个通义千问的 apiKey 就能调几十个其他厂商的模型；但「实际计费 / 配额」走的是通义千问账号。
        </p>
        <p>每张卡右上角「当前使用」单选决定对话实际调用的厂商；选中厂商的配置（Key / URL / 模型）随设置一并持久化。</p>
        <p>点模型行右侧的 ↻ 可在改完 API Key / Base URL 后重新拉取该厂商模型列表。</p>
      </div>
    </SettingCard>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted } from "vue";
import { useSettingsStore } from "../stores/settings";
import type { ProviderConfig } from "../stores/settings";
import SettingCard from "./SettingCard.vue";
import SettingRow from "./SettingRow.vue";

/**
 * Settings → 模型配置 Tab：每个厂商一张独立完整配置卡，全部并列展示。
 * 单选「当前使用」切换对话实际调用的厂商（持久化）。
 */
const settingsStore = useSettingsStore();

/** 出厂内置厂商（不可删除） */
const BUILTIN_IDS = new Set(["deepseek", "qwen", "ollama-qwen", "zhipu"]);
function isBuiltin(id: string): boolean {
  return BUILTIN_IDS.has(id);
}

const activeProviderId = computed(() => settingsStore.settings.activeProvider || "");

/** 某厂商的模型下拉项：有拉取缓存用缓存，否则回退到手写 model（保证不空） */
function modelOptionsOf(p: ProviderConfig): Array<{ id: string; name: string }> {
  if (p.models && p.models.length > 0) return p.models;
  return p.model ? [{ id: p.model, name: `${p.model}（默认）` }] : [];
}

function loadingModelsOf(id: string): boolean {
  return settingsStore.isModelLoading(id);
}

/** 进入页面即拉取所有厂商模型列表（并列展示，每卡自带模型下拉） */
onMounted(() => {
  settingsStore.settings.providers.forEach((p) => settingsStore.fetchModels(p.id));
});

/** 单选「当前使用」：切换对话实际调用的厂商并落盘（下次打开即默认） */
function selectVendor(id: string) {
  settingsStore.setActiveProvider(id);
  settingsStore.saveToServer();
}

/** 局部更新某厂商字段并即时落盘 */
function updateField(
  id: string,
  field: "name" | "apiKey" | "baseURL" | "model",
  value: string
) {
  const patch: Partial<ProviderConfig> = {};
  if (field === "name") patch.name = value;
  else if (field === "apiKey") patch.apiKey = value;
  else if (field === "baseURL") patch.baseURL = value;
  else if (field === "model") patch.model = value;
  settingsStore.updateProvider(id, patch);
  settingsStore.saveToServer();
}

/** 新增自定义 OpenAI 兼容厂商并立即选中 */
function addVendor() {
  const id = `custom-${Date.now()}`;
  settingsStore.settings.providers.push({
    id,
    name: "自定义厂商",
    baseURL: "",
    apiKey: "",
    model: "",
    description: "自定义 OpenAI 兼容厂商",
    models: [],
  });
  settingsStore.setActiveProvider(id);
  settingsStore.saveToServer();
}

/** 删除自定义厂商（内置不可删）；若删的是当前厂商则回退到第一个 */
function removeVendor(id: string) {
  const idx = settingsStore.settings.providers.findIndex((p) => p.id === id);
  if (idx === -1) return;
  settingsStore.settings.providers.splice(idx, 1);
  if (settingsStore.settings.activeProvider === id) {
    const first = settingsStore.settings.providers[0];
    if (first) settingsStore.setActiveProvider(first.id);
  }
  settingsStore.saveToServer();
}
</script>

<style scoped>
.model-tab {
  display: flex;
  flex-direction: column;
  gap: 18px;
}

/* 顶部标题 + 新增 */
.mt-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16px;
}
.mt-title {
  font-size: 16px;
  font-weight: 600;
  margin: 0;
  color: var(--text-primary);
}
.mt-hint {
  font-size: 12px;
  color: var(--text-muted);
  margin: 6px 0 0;
  line-height: 1.6;
  max-width: 560px;
}

/* 厂商卡片网格：自适应 2 列，小屏自动单列 */
.vendor-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(380px, 1fr));
  gap: 16px;
}
.vendor-card {
  transition: border-color 0.15s, box-shadow 0.15s;
}
.vendor-card.is-active {
  border-color: var(--accent);
  box-shadow: 0 0 0 1px var(--accent), 0 8px 22px rgba(var(--accent-rgb), 0.15);
}

/* 卡片头：当前使用单选 + 名称 + 删除 */
.vc-head {
  display: flex;
  align-items: center;
  gap: 10px;
}
.vc-active {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 3px 8px;
  border-radius: 999px;
  border: 1px solid var(--border);
  background: var(--bg-input);
  cursor: pointer;
  flex-shrink: 0;
  transition: border-color 0.15s, background 0.15s, color 0.15s;
}
.vc-active.on {
  border-color: var(--accent);
  background: rgba(var(--accent-rgb), 0.12);
  color: var(--accent);
}
.vc-radio {
  width: 15px;
  height: 15px;
  accent-color: var(--accent);
  cursor: pointer;
}
.vc-active-text {
  font-size: 12px;
  font-weight: 600;
  line-height: 1;
}
.vc-name {
  font-size: 15px;
  font-weight: 600;
  color: var(--text-primary);
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.vc-badge {
  font-size: 11px;
  padding: 2px 7px;
  border-radius: 999px;
  background: var(--bg-input);
  color: var(--text-muted);
  border: 1px solid var(--border);
  flex-shrink: 0;
}
.vc-del {
  flex-shrink: 0;
  width: 22px;
  height: 22px;
  border: none;
  background: none;
  color: var(--text-muted);
  font-size: 14px;
  border-radius: 4px;
  cursor: pointer;
}
.vc-del:hover {
  background: rgba(220, 60, 60, 0.15);
  color: #e55;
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

/* 模型下拉：改用 Element Plus el-select（filterable 支持关键字搜索过滤）。
   宽度交由所在行决定（独立时占满整行，模型行内与刷新按钮并排时自适应）。
   高度对齐输入框，避免行内控件高低不齐。 */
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

/* 加载/空态文案占据剩余宽度，使右侧刷新按钮始终贴右对齐 */
.model-loading,
.model-empty {
  flex: 1 1 auto;
  min-width: 0;
  font-size: 12.5px;
  color: var(--text-muted);
}
.model-empty {
  color: var(--warning);
}

/* 新增厂商按钮 */
.vendor-add {
  flex-shrink: 0;
  align-self: center;
  padding: 8px 16px;
  border: 1px dashed var(--border);
  border-radius: 8px;
  background: none;
  color: var(--text-secondary);
  font-size: 13px;
  cursor: pointer;
  transition: border-color 0.15s, color 0.15s;
}
.vendor-add:hover {
  border-color: var(--accent);
  color: var(--accent);
}

/* 提供商概览（#42 从「数据」页迁入）：厂商 / Key 状态的紧凑汇总列表 */
.provider-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.provider-item {
  display: grid;
  grid-template-columns: 120px 1fr auto;
  gap: 12px;
  align-items: center;
  padding: 10px 12px;
  background: var(--bg-input);
  border: 1px solid var(--border);
  border-radius: 8px;
  font-size: 13px;
}
.provider-name { font-weight: 600; color: var(--text-primary); }
.provider-url {
  font-family: var(--font-mono, monospace);
  font-size: 12px;
  color: var(--text-muted);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.provider-key {
  font-size: 11px;
  padding: 3px 10px;
  border-radius: 999px;
  background: var(--bg-secondary);
  color: var(--text-muted);
}
.provider-key.ready {
  background: rgba(var(--success-rgb, 47, 168, 79), 0.12);
  color: var(--success);
}

.model-tip {
  padding: 0;
  font-size: 13px;
  color: var(--text-secondary);
  line-height: 1.7;
}
.model-tip p {
  margin: 0 0 6px;
}
.model-tip strong {
  color: var(--text-primary);
  font-weight: 600;
}
.model-tip p:last-child {
  margin: 0;
  color: var(--text-muted);
}
</style>
