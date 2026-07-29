<template>
  <section class="stab-body">
    <h4 class="stab-title">模型配置</h4>
    <p class="stab-desc">选择 LLM 厂商（Provider）和该厂商下的具体模型；填入 API Key 与 Base URL 后保存。</p>

    <div class="stab-field">
      <label>当前厂商</label>
      <select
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
    </div>

    <!-- P2-模型二级：选完厂商后再选模型，下拉只列该厂商下的模型 -->
    <div class="stab-field">
      <label>模型</label>
      <div v-if="loadingModels" class="stab-hint">正在从 {{ currentProvider?.name }} 拉取模型列表…</div>
      <select
        v-else-if="currentProviderModelOptions.length"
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
      <div v-else class="stab-hint">
        该厂商暂无可用模型，请确认 API Key / Base URL 正确后点「保存设置」刷新。
      </div>
    </div>

    <div class="stab-field">
      <label>API Key</label>
      <input
        type="password"
        :value="currentProvider?.apiKey || ''"
        @input="(e) => handleApiKeyChange((e.target as HTMLInputElement).value)"
        placeholder="输入 API Key"
      />
    </div>

    <div class="stab-field">
      <label>Base URL</label>
      <input
        :value="currentProvider?.baseURL || ''"
        @input="(e) => handleBaseURLChange((e.target as HTMLInputElement).value)"
        placeholder="API 端点地址"
      />
    </div>

    <div class="stab-tip">
      <strong>为什么厂商下拉里有「通义千问」却能选 kimi / MiniMax？</strong><br />
      阿里云 DashScope 把 kimi、智谱、小米、MiniMax 等第三方模型都接到了同一个 OpenAI 兼容 API 上，一个
      通义千问的 apiKey 就能调几十个其他厂商的模型。但「实际计费 / 配额」走的是通义千问账号，不是模型名里的前缀。
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, watch } from "vue";
import { useSettingsStore } from "../stores/settings";

/**
 * Settings → 模型配置 Tab
 * - 厂商下拉（来自已配置的 providers）
 * - 该厂商下模型下拉（from availableModels，on watch activeProvider 自动拉取）
 * - API Key / Base URL 编辑
 */
const settingsStore = useSettingsStore();

const activeProviderId = computed(() => settingsStore.settings.activeProvider || "");

const currentProvider = computed(() =>
  settingsStore.settings.providers.find((p) => p.id === activeProviderId.value)
);

/** 当前厂商下的模型列表（来自 settingsStore.availableModels，由后端动态拉取） */
const currentProviderModelOptions = computed(() => {
  // availableModels 是后端按 activeProvider 拉回的最新列表；若为空回退到该厂商默认 model
  const list = settingsStore.availableModels
    .filter((m) => m.providerId === activeProviderId.value || !m.providerId)
    .map((m) => ({ id: m.id, name: m.name }));
  const cur = currentProvider.value;
  if (list.length === 0 && cur) {
    return [{ id: cur.model, name: `${cur.model}（默认）` }];
  }
  return list;
});

const currentProviderModel = computed(() => {
  return settingsStore.activeProvider?.model || currentProvider.value?.model || "";
});

const loadingModels = computed(() => settingsStore.loadingModels);

// 切换厂商 → 重新拉取模型列表
watch(activeProviderId, (pid) => {
  if (pid) settingsStore.fetchModels(pid);
}, { immediate: true });

function handleProviderChange(id: string) {
  settingsStore.setActiveProvider(id);
}

function handleModelChange(model: string) {
  const p = currentProvider.value;
  if (p) settingsStore.updateProvider(p.id, { model });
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
.stab-body { display: flex; flex-direction: column; gap: 16px; }
.stab-title { font-size: 16px; font-weight: 600; margin: 0; }
.stab-desc { font-size: 13px; color: var(--text-muted); margin: 0; line-height: 1.6; }
.stab-field { display: flex; flex-direction: column; gap: 6px; }
.stab-field label { font-size: 13px; color: var(--text-secondary); font-weight: 500; }
.stab-field input,
.stab-field select {
  padding: 8px 12px;
  background: var(--bg-input);
  border: 1px solid var(--border);
  border-radius: var(--radius);
  color: var(--text-primary);
  font-size: 14px;
  outline: none;
  font-family: var(--font-sans);
}
.stab-field input:focus,
.stab-field select:focus { border-color: var(--accent); }
.stab-hint {
  padding: 10px 12px;
  background: var(--bg-input);
  border: 1px dashed var(--border);
  border-radius: var(--radius);
  font-size: 12px;
  color: var(--text-muted);
}
.stab-tip {
  margin-top: 8px;
  padding: 12px 14px;
  background: var(--bg-input);
  border-left: 3px solid var(--accent);
  border-radius: var(--radius);
  font-size: 12px;
  color: var(--text-secondary);
  line-height: 1.6;
}
</style>
