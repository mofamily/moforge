import { defineStore } from "pinia";
import { ref, computed } from "vue";

/**
 * 单个模型提供商的配置项（前端设置面板使用，与后端 ProviderConfig 对应）。
 */
export interface ProviderConfig {
  /** 提供商唯一标识 */
  id: string;
  /** 展示名称 */
  name: string;
  /** 服务基址 */
  baseURL: string;
  /** 访问密钥 */
  apiKey: string;
  /** 默认模型 */
  model: string;
  /** 可选描述 */
  description?: string;
}

/**
 * 应用设置：模型提供商、界面主题、执行策略等，持久化为单个配置对象。
 */
export interface AppSettings {
  /** 当前选中的提供商 id */
  activeProvider: string;
  /** 全部提供商列表 */
  providers: ProviderConfig[];
  /** 界面主题 */
  theme: "dark" | "light";
  /** UI 字体大小（像素） */
  fontSize: number;
  /** 单次任务最大对话轮数 */
  maxTurns: number;
  /** 单个工具调用超时（秒） */
  toolTimeout: number;
  /** 执行策略分组 */
  execution: {
    /** 执行模式：直接执行 / 先出计划 */
    mode: "direct" | "plan";
    /** 是否自动确认安全操作 */
    autoConfirmSafe: boolean;
    /** 是否自动确认破坏性操作 */
    autoConfirmDestructive: boolean;
    /** 复杂度阈值（超过需人工确认） */
    complexityThreshold: number;
    /** 是否允许 Agent 主动中断征询用户 */
    interruptEnabled: boolean;
    /** 是否自动给出下一步建议 */
    autoSuggest: boolean;
    /** 最大迭代次数 */
    maxIterations: number;
  };
  /**
   * §4.8.1 权限预设档位（四档杠杆，真正驱动 core 工具门禁）：
   * - autonomous 自主：读写全放行，仅硬底线（删文件/git push）确认
   * - balanced  均衡（默认）：写操作**首次确认**，勾选「记住」后本会话放行（信任渐进）
   * - cautious  谨慎：写操作**每次确认**，不接受「记住」
   * - strict    严格：所有工具（含只读）每次确认
   */
  permissionPreset: 'autonomous' | 'balanced' | 'cautious' | 'strict';
  /**
   * §4.8 监督粒度（与档位正交，只会更严不会更松）：
   * off=不额外加强 / step=计划模式每步确认（默认）/ risky-only=风险步骤与工具强制确认 / full=每个工具都确认
   */
  supervision: 'off' | 'step' | 'risky-only' | 'full';
}

/**
 * 设置 Store — 维护模型提供商、主题、执行策略等用户偏好，并负责
 * 与 localStorage / 后端配置接口的读写同步。
 */
export const useSettingsStore = defineStore("settings", () => {
  const isOpen = ref(false);
  const initialized = ref(false);
  // P1：默认 UI 版本改为 V3 终态（index.html 入口现已指向 main-v3.ts；旧默认值 'v1' 会导致打开即见 V1 旧布局）
  const uiVersion = ref<string>(localStorage.getItem("ai-tool-ui-version") || "v3");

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
    permissionPreset: 'balanced',
    supervision: 'step',
  });

  const activeProvider = computed(() =>
    settings.value.providers.find((p) => p.id === settings.value.activeProvider)
  );

  const apiKey = computed(() => activeProvider.value?.apiKey || "");

  /** 启动时加载设置：先读 localStorage 缓存，再与后端配置合并，最后落盘并应用主题 */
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

  /** 将当前设置写入 localStorage 并同步到后端配置接口 */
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

  /** 打开设置面板 */
  function openSettings() { isOpen.value = true; }
  /** 关闭设置面板 */
  function closeSettings() { isOpen.value = false; }
  /** 切换设置面板开关状态 */
  function toggleSettings() { isOpen.value = !isOpen.value; }

  /**
   * 将当前主题写入 <html data-theme>，并桥接 Element Plus 暗色主题所需的
   * <html class="dark">（Element Plus 暗色依赖 .dark 类而非 data-theme 属性）。
   * 持久化到 localStorage，供下次启动 initTheme 还原。
   */
  function applyTheme() {
    const theme = settings.value.theme;
    document.documentElement.setAttribute("data-theme", theme);
    if (theme === "dark") {
      document.documentElement.classList.add("dark");
    } else {
      document.documentElement.classList.remove("dark");
    }
    localStorage.setItem("ai-tool-theme", theme);
  }

  /** 在 dark/light 主题间切换，并立即生效与保存 */
  function toggleTheme() {
    settings.value.theme = settings.value.theme === "dark" ? "light" : "dark";
    applyTheme();
    saveToServer();
  }

  /** 应用初始化主题：优先使用已保存值，否则跟随系统偏好 */
  function initTheme() {
    const stored = localStorage.getItem("ai-tool-theme") as "dark" | "light" | null;
    if (stored) {
      settings.value.theme = stored;
    } else if (window.matchMedia?.("(prefers-color-scheme: light)").matches) {
      settings.value.theme = "light";
    }
    applyTheme();
  }

  /** 以局部字段合并更新设置对象 */
  function updateSettings(partial: Partial<AppSettings>) {
    Object.assign(settings.value, partial);
  }

  /** 切换当前选中的模型提供商 */
  function setActiveProvider(id: string) {
    settings.value.activeProvider = id;
  }

  /** 设置当前 UI 版本（v1/v2），并持久化 */
  function setUiVersion(version: string) {
    uiVersion.value = version;
    localStorage.setItem("ai-tool-ui-version", version);
  }

  /** 按 id 局部更新某个提供商的配置字段 */
  function updateProvider(id: string, partial: Partial<ProviderConfig>) {
    const idx = settings.value.providers.findIndex((p) => p.id === id);
    if (idx !== -1) {
      settings.value.providers[idx] = { ...settings.value.providers[idx], ...partial };
    }
  }

  /** 问题8/§4.8：从后端拉取指定 Provider 的可用模型列表 */
  const availableModels = ref<{ id: string; name: string; isVision?: boolean }[]>([]);

  async function fetchModels(providerId?: string) {
    const pid = providerId || settings.value.activeProvider;
    if (!pid) return;
    try {
      const res = await fetch(`/api/config/models?providerId=${encodeURIComponent(pid)}`);
      if (res.ok) {
        const data = await res.json();
        availableModels.value = data.models || [];
      }
    } catch {
      // 静默兜底
    }
  }

  /** 问题8/§4.8：切换模型（更新 provider.model） */
  function setActiveModel(modelId: string) {
    const provider = activeProvider.value;
    if (provider) {
      updateProvider(provider.id, { model: modelId });
    }
  }

  return {
    isOpen,
    initialized,
    uiVersion,
    settings,
    activeProvider,
    apiKey,
    availableModels,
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
    fetchModels,
    setActiveModel,
  };
});
