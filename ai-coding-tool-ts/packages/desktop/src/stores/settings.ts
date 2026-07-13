import { defineStore } from "pinia";
import { ref, computed } from "vue";

/** ProviderConfig — 单个 LLM 服务商的接入配置。 */
export interface ProviderConfig {
  id: string;
  name: string;
  baseURL: string;
  apiKey: string;
  model: string;
  description?: string;
}

/** AppSettings — 应用的完整可持久化设置。 */
export interface AppSettings {
  activeProvider: string;
  providers: ProviderConfig[];
  theme: "dark" | "light";
  fontSize: number;
  maxTurns: number;
  toolTimeout: number;
}

/** 负责：维护模型 / Agent / 外观等设置，以及设置面板的开关状态。 */
export const useSettingsStore = defineStore("settings", () => {
  const isOpen = ref(false);

  const settings = ref<AppSettings>({
    activeProvider: "deepseek",
    providers: [
      {
        id: "deepseek",
        name: "DeepSeek",
        baseURL: "https://api.deepseek.com/v1",
        apiKey: "",
        model: "deepseek-chat",
        description: "编程能力强，价格便宜",
      },
      {
        id: "qwen",
        name: "通义千问",
        baseURL: "https://dashscope.aliyuncs.com/compatible-mode/v1",
        apiKey: "",
        model: "qwen-plus",
        description: "中文能力强，性价比高",
      },
      {
        id: "ollama-qwen",
        name: "Ollama 千问",
        baseURL: "http://localhost:11434/v1",
        apiKey: "ollama",
        model: "qwen2.5:7b",
        description: "本地运行，免费",
      },
      {
        id: "zhipu",
        name: "智谱 GLM",
        baseURL: "https://open.bigmodel.cn/api/paas/v4",
        apiKey: "",
        model: "glm-4-flash",
        description: "国产大模型，免费额度",
      },
    ],
    theme: "dark",
    fontSize: 14,
    maxTurns: 30,
    toolTimeout: 120,
  });

  const activeProvider = computed(() =>
    settings.value.providers.find((p) => p.id === settings.value.activeProvider)
  );

  function openSettings() {
    isOpen.value = true;
  }

  function closeSettings() {
    isOpen.value = false;
  }

  function toggleSettings() {
    isOpen.value = !isOpen.value;
  }

  function updateSettings(partial: Partial<AppSettings>) {
    Object.assign(settings.value, partial);
  }

  function setActiveProvider(id: string) {
    settings.value.activeProvider = id;
  }

  function addProvider(provider: ProviderConfig) {
    settings.value.providers.push(provider);
  }

  function removeProvider(id: string) {
    settings.value.providers = settings.value.providers.filter((p) => p.id !== id);
  }

  function updateProvider(id: string, updates: Partial<ProviderConfig>) {
    const idx = settings.value.providers.findIndex((p) => p.id === id);
    if (idx !== -1) {
      settings.value.providers[idx] = { ...settings.value.providers[idx], ...updates };
    }
  }

  return {
    isOpen,
    settings,
    activeProvider,
    openSettings,
    closeSettings,
    toggleSettings,
    updateSettings,
    setActiveProvider,
    addProvider,
    removeProvider,
    updateProvider,
  };
});
