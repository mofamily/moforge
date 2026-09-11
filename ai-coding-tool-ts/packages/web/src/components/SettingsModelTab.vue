<template>
  <div class="model-tab">
    <SettingCard title="模型配置" desc="选择 LLM 厂商、模型，并填写 API Key 与 Base URL">
      <SettingRow title="当前厂商" desc="选择你要使用的模型服务提供商">
        <select
          class="modern-select"
          :value="activeProviderId"
          @change="(e) => handleProviderChange((e.target as HTMLSelectElement).value)"
        >
          <option
            v-for="p in settingsStore.settings.providers"
            :key="p.id"
            :value="p.id"
          >
            {{ p.name }}
          </option>
        </select>
      </SettingRow>

      <SettingRow title="模型" desc="选择该厂商下的具体模型">
        <select
          v-if="!loadingModels && currentProviderModelOptions.length"
          class="modern-select"
          :value="currentProviderModel"
          @change="(e) => handleModelChange((e.target as HTMLSelectElement).value)"
        >
          <option
            v-for="m in currentProviderModelOptions"
            :key="m.id"
            :value="m.id"
          >
            {{ m.name }}
          </option>
        </select>
        <span v-else-if="loadingModels" class="model-loading">正在拉取模型列表…</span>
        <span v-else class="model-empty">暂无可用模型，请检查 API Key / Base URL</span>
      </SettingRow>

      <SettingRow title="API Key" desc="厂商提供的访问密钥（本地存储，不会上传）">
        <input
          type="password"
          class="modern-input"
          :value="currentProvider?.apiKey || ''"
          @input="(e) => handleApiKeyChange((e.target as HTMLInputElement).value)"
          placeholder="输入 API Key"
        />
      </SettingRow>

      <SettingRow title="Base URL" desc="API 端点地址，通常无需修改">
        <input
          class="modern-input"
          :value="currentProvider?.baseURL || ''"
          @input="(e) => handleBaseURLChange((e.target as HTMLInputElement).value)"
          placeholder="API 端点地址"
        />
      </SettingRow>
    </SettingCard>

    <SettingCard title="说明">
      <div class="model-tip">
        <p><strong>为什么厂商下拉里有「通义千问」却能选 kimi / MiniMax？</strong></p>
        <p>
          阿里云 DashScope 把 kimi、智谱、小米、MiniMax 等第三方模型都接到了同一个 OpenAI 兼容 API 上，一个
          通义千问的 apiKey 就能调几十个其他厂商的模型。但「实际计费 / 配额」走的是通义千问账号，不是模型名里的前缀。
        </p>
      </div>
    </SettingCard>
  </div>
</template>

<script setup lang="ts">
import { computed, watch } from "vue";
import { useSettingsStore } from "../stores/settings";
import SettingCard from "./SettingCard.vue";
import SettingRow from "./SettingRow.vue";

/**
 * Settings → 模型配置 Tab（现代化样式）
 */
const settingsStore = useSettingsStore();

const activeProviderId = computed(() => settingsStore.settings.activeProvider || "");

const currentProvider = computed(() =>
  settingsStore.settings.providers.find((p) => p.id === activeProviderId.value)
);

const currentProviderModelOptions = computed(() => {
  const p = currentProvider.value;
  if (p?.models && p.models.length > 0) {
    return p.models;
  }
  return p ? [{ id: p.model, name: `${p.model}（默认）` }] : [];
});

const currentProviderModel = computed(() => {
  return settingsStore.activeProvider?.model || currentProvider.value?.model || "";
});

const loadingModels = computed(() => settingsStore.isModelLoading(activeProviderId.value));

watch(activeProviderId, (pid) => {
  if (pid) settingsStore.fetchModels(pid);
}, { immediate: true });

function handleProviderChange(id: string) {
  settingsStore.setActiveProvider(id);
  settingsStore.saveToServer();
}

function handleModelChange(model: string) {
  const p = currentProvider.value;
  if (p) settingsStore.updateProvider(p.id, { model });
  settingsStore.saveToServer();
}

function handleApiKeyChange(value: string) {
  const p = currentProvider.value;
  if (p) settingsStore.updateProvider(p.id, { apiKey: value });
}

function handleBaseURLChange(value: string) {
  const p = currentProvider.value;
  if (p) settingsStore.updateProvider(p.id, { baseURL: value });
}
</script>

<style scoped>
.model-tab {
  display: flex;
  flex-direction: column;
  gap: 20px;
}

.modern-select,
.modern-input {
  width: 220px;
  height: 36px;
  padding: 0 12px;
  background: var(--bg-input);
  border: 1px solid var(--border);
  border-radius: 8px;
  color: var(--text-primary);
  font-size: 14px;
  outline: none;
  transition: border-color 0.15s, box-shadow 0.15s;
  font-family: var(--font-sans);
}
.modern-input {
  width: 280px;
}
.modern-select:focus,
.modern-input:focus {
  border-color: var(--accent);
  box-shadow: 0 0 0 2px rgba(var(--accent-rgb), 0.15);
}

.model-loading,
.model-empty {
  font-size: 13px;
  color: var(--text-muted);
}
.model-empty {
  color: var(--warning);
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
