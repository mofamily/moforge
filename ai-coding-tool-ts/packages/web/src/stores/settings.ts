import { defineStore } from "pinia";
import { ref, computed } from "vue";

export interface ProviderConfig {
  id: string;
  name: string;
  baseURL: string;
  apiKey: string;
  model: string;
  description?: string;
}

export interface AppSettings {
  activeProvider: string;
  providers: ProviderConfig[];
  theme: "dark" | "light";
  fontSize: number;
  maxTurns: number;
  toolTimeout: number;
  execution: {
    mode: "direct" | "plan";
    autoConfirmSafe: boolean;
    autoConfirmDestructive: boolean;
    complexityThreshold: number;
    interruptEnabled: boolean;
    autoSuggest: boolean;
    maxIterations: number;
  };
}

export const useSettingsStore = defineStore("settings", () => {
  const isOpen = ref(false);
  const initialized = ref(false);
  const uiVersion = ref<string>(localStorage.getItem("ai-tool-ui-version") || "v1");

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
    execution: {
      mode: "direct",
      autoConfirmSafe: true,
      autoConfirmDestructive: false,
      complexityThreshold: 3,
      interruptEnabled: true,
      autoSuggest: true,
      maxIterations: 3,
    },
  });

  const activeProvider = computed(() =>
    settings.value.providers.find((p) => p.id === settings.value.activeProvider)
  );

  const apiKey = computed(() => activeProvider.value?.apiKey || "");

  async function loadFromServer() {
    // 优先从 localStorage 恢复（更快）
    try {
      const cached = localStorage.getItem("aitool-config");
      if (cached) {
        const parsed = JSON.parse(cached);
        settings.value = { ...settings.value, ...parsed };
      }
    } catch { /* ignore */ }

    // 然后从服务端同步（可能更新）
    try {
      const res = await fetch("/api/config");
      if (res.ok) {
        const data = await res.json();
        settings.value = { ...settings.value, ...data };
      }
    } catch {
      // use defaults
    }

    applyTheme();
    try {
      localStorage.setItem("aitool-config", JSON.stringify(settings.value));
    } catch { /* ignore */ }
    initialized.value = true;
  }

  async function saveToServer() {
    try {
      localStorage.setItem("aitool-config", JSON.stringify(settings.value));
    } catch { /* ignore */ }
    try {
      await fetch("/api/config", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(settings.value),
      });
    } catch {
      // save failed silently
    }
  }

  function openSettings() { isOpen.value = true; }
  function closeSettings() { isOpen.value = false; }
  function toggleSettings() { isOpen.value = !isOpen.value; }

  function applyTheme() {
    document.documentElement.setAttribute("data-theme", settings.value.theme);
    localStorage.setItem("ai-tool-theme", settings.value.theme);
  }

  function toggleTheme() {
    settings.value.theme = settings.value.theme === "dark" ? "light" : "dark";
    applyTheme();
    saveToServer();
  }

  function initTheme() {
    const stored = localStorage.getItem("ai-tool-theme") as "dark" | "light" | null;
    if (stored) {
      settings.value.theme = stored;
    } else if (window.matchMedia?.("(prefers-color-scheme: light)").matches) {
      settings.value.theme = "light";
    }
    applyTheme();
  }

  function updateSettings(partial: Partial<AppSettings>) {
    Object.assign(settings.value, partial);
  }

  function setActiveProvider(id: string) {
    settings.value.activeProvider = id;
  }

  function setUiVersion(version: string) {
    uiVersion.value = version;
    localStorage.setItem("ai-tool-ui-version", version);
  }

  function updateProvider(id: string, partial: Partial<ProviderConfig>) {
    const idx = settings.value.providers.findIndex((p) => p.id === id);
    if (idx !== -1) {
      settings.value.providers[idx] = { ...settings.value.providers[idx], ...partial };
    }
  }

  return {
    isOpen,
    initialized,
    uiVersion,
    settings,
    activeProvider,
    apiKey,
    loadFromServer,
    saveToServer,
    openSettings,
    closeSettings,
    toggleSettings,
    applyTheme,
    toggleTheme,
    initTheme,
    updateSettings,
    setActiveProvider,
    setUiVersion,
    updateProvider,
  };
});
