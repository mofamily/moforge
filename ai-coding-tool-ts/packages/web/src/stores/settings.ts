import { defineStore } from "pinia";
import { ref, computed } from "vue";
import { getAuthHeaders } from "../api/auth";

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
  /**
   * 该厂商下的模型列表（缓存）。
   * 选完厂商后由前端实时从后端 /api/config/models 拉取并写入此处，
   * 实现「厂商 → 模型」二级结构（每厂商独立缓存，不再用全局单例）。
   */
  models?: ModelOption[];
}

/**
 * 单个可选模型（厂商二级结构中的「模型」一层）。
 */
export interface ModelOption {
  /** 模型标识，发给后端使用的真实 id（如 deepseek-chat） */
  id: string;
  /** 展示名称 */
  name: string;
  /** 是否视觉多模态模型 */
  isVision?: boolean;
}

/**
 * 应用设置：模型提供商、界面主题、执行策略等，持久化为单个配置对象。
 */
export interface AppSettings {
  /** 当前选中的提供商 id */
  activeProvider: string;
  /** 全部提供商列表 */
  providers: ProviderConfig[];
  /** 界面主题：dark / light / system（跟随系统） */
  theme: "dark" | "light" | "system";
  /** UI 字体大小（像素） */
  fontSize: number;
  /** 单次任务最大对话轮数 */
  maxTurns: number;
  /** 单个工具调用超时（秒） */
  toolTimeout: number;
  /** 上下文窗口预算（token）：超出 85% 自动裁剪历史、超出 90% 压缩为摘要（§4.7 上下文编排） */
  maxContextTokens: number;
  /**
   * 执行模式（plan/direct 覆盖，默认 auto 由意图分析自动决定）：
   * - auto   ：LLM 意图分析判复杂度，复杂任务先出计划、简单任务直接执行（推荐默认）
   * - direct ：跳过计划直接执行（适合明确的小改动）
   * - plan   ：强制先出多步计划再执行（适合大型/高风险任务）
   * 权限相关（确认/监督/信任渐进）由 permissionPreset + supervision + toolPermissions 真正驱动，
   * 不再保留 execution 下的 autoConfirm* / complexityThreshold / interruptEnabled / autoSuggest /
   * maxIterations 等只读镜像字段——此前它们从不被 core 读取，属于「设置了没用」的死设置。
   */
  execution: {
    mode: "auto" | "direct" | "plan";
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
  /**
   * §4.8 各命令细项权限覆盖（"各命令细项开关"）：按工具名覆盖档位裁决。
   * - allow：该工具直接放行（仍受硬底线约束，删除 / git push 等永远确认）
   * - deny ：该工具每次确认、不可「记住」
   * - ask  ：该工具每次确认、可「记住」（信任渐进）
   * 未列出的工具走 permissionPreset 档位。键为工具名（如 file_write / bash / git_push）。
   */
  toolPermissions: Record<string, 'allow' | 'deny' | 'ask'>;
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
        models: [],
      },
      {
        id: "qwen",
        name: "通义千问",
        baseURL: "https://dashscope.aliyuncs.com/compatible-mode/v1",
        apiKey: "",
        model: "qwen-plus",
        description: "中文能力强，性价比高",
        models: [],
      },
      {
        id: "ollama-qwen",
        name: "Ollama 千问",
        baseURL: "http://localhost:11434/v1",
        apiKey: "ollama",
        model: "qwen2.5:7b",
        description: "本地运行，免费",
        models: [],
      },
      {
        id: "zhipu",
        name: "智谱 GLM",
        baseURL: "https://open.bigmodel.cn/api/paas/v4",
        apiKey: "",
        model: "glm-4-flash",
        description: "国产大模型，免费额度",
        models: [],
      },
    ],
    theme: "dark",
    fontSize: 14,
    maxTurns: 30,
    toolTimeout: 120,
    maxContextTokens: 8192,
    execution: {
      mode: "auto",
    },
    permissionPreset: 'balanced',
    supervision: 'step',
    toolPermissions: {},
  });

  const activeProvider = computed(() =>
    settings.value.providers.find((p) => p.id === settings.value.activeProvider)
  );

  const apiKey = computed(() => activeProvider.value?.apiKey || "");

  /** 启动时加载设置：先读 localStorage 缓存，再与后端配置合并，最后落盘并应用主题 */
  async function loadFromServer() {
    // 优先从 localStorage 恢复（更快）
    try {
      // 品牌改名（2026-09-17）：存储键 aitool-config → mofang-config。
      // 首次启动做一次性迁移，避免用户已保存的 API Key / 厂商配置丢失。
      const legacy = localStorage.getItem("mofang-config");
      if (legacy && !localStorage.getItem("mofang-config")) {
        localStorage.setItem("mofang-config", legacy);
        localStorage.removeItem("mofang-config");
      }
      const cached = localStorage.getItem("mofang-config");
      if (cached) {
        const parsed = JSON.parse(cached);
        settings.value = { ...settings.value, ...parsed };
      }
    } catch { /* ignore */ }

    // 然后从服务端同步（可能更新）
    try {
      const res = await fetch("/api/config", { headers: { ...getAuthHeaders() } });
      if (res.ok) {
        const data = await res.json();
        settings.value = { ...settings.value, ...data };
      }
    } catch {
      // use defaults
    }

    // 同步完成后，实时拉取当前激活厂商的模型列表（二级结构：每厂商独立缓存，
    // 后端 config 不含 models 字段，必须由前端拉 /api/config/models 填充）。
    fetchModels();

    applyTheme();
    applyFontSize();
    try {
      localStorage.setItem("mofang-config", JSON.stringify(settings.value));
    } catch { /* ignore */ }
    initialized.value = true;
  }

  /** 将当前设置写入 localStorage 并同步到后端配置接口 */
  async function saveToServer() {
    try {
      localStorage.setItem("mofang-config", JSON.stringify(settings.value));
    } catch { /* ignore */ }
    try {
      await fetch("/api/config", {
        method: "PUT",
        headers: { "Content-Type": "application/json", ...getAuthHeaders() },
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
   * 新增 system 选项：根据系统偏好自动映射为 dark/light。
   */
  function applyTheme() {
    const storedTheme = settings.value.theme;
    const effectiveTheme =
      storedTheme === "system"
        ? window.matchMedia?.("(prefers-color-scheme: dark)").matches
          ? "dark"
          : "light"
        : storedTheme;
    document.documentElement.setAttribute("data-theme", effectiveTheme);
    if (effectiveTheme === "dark") {
      document.documentElement.classList.add("dark");
    } else {
      document.documentElement.classList.remove("dark");
    }
    localStorage.setItem("ai-tool-theme", storedTheme);
  }

  /**
   * 将「字号大小」写入根节点的 --chat-font-size CSS 变量，
   * 供会话区（MessageBubbleV2 等）按用户设置缩放文字，使该设置真正生效。
   * 不依赖任何主题，浅色/深色均适用。
   */
  function applyFontSize() {
    const size = settings.value.fontSize || 14;
    document.documentElement.style.setProperty("--chat-font-size", `${size}px`);
  }

  /** 在 dark → light → system 之间循环切换，并立即生效与保存 */
  function toggleTheme() {
    const order: Array<"dark" | "light" | "system"> = ["dark", "light", "system"];
    const idx = order.indexOf(settings.value.theme);
    settings.value.theme = order[(idx + 1) % order.length];
    applyTheme();
    saveToServer();
  }

  /** 应用初始化主题：优先使用已保存值，否则默认 system（跟随系统偏好） */
  function initTheme() {
    const stored = localStorage.getItem("ai-tool-theme") as "dark" | "light" | "system" | null;
    if (stored) {
      settings.value.theme = stored;
    } else {
      settings.value.theme = "system";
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

  /**
   * 每厂商「模型拉取中」的 loading 态（不持久化，仅前端运行时用），key = providerId。
   * 取代原先全局唯一的 loading 变量，支持多个厂商并行/独立加载提示。
   */
  const modelLoadingMap = ref<Record<string, boolean>>({});

  /** 判断某厂商模型是否正在拉取 */
  function isModelLoading(providerId: string): boolean {
    return !!modelLoadingMap.value[providerId];
  }

  /**
   * 实时拉取指定 Provider 的可用模型列表，并写入该 provider.models（二级结构核心）。
   * 用户选完厂商即触发，不再使用全局单例 availableModels。
   * 失败时保留上一次缓存，不影响使用；参数非法（非已配置 providerId）直接忽略，避免无意义 404。
   */
  async function fetchModels(providerId?: string) {
    const pid = providerId || settings.value.activeProvider;
    if (!pid) return;
    const provider = settings.value.providers.find((p) => p.id === pid);
    if (!provider) {
      console.warn(`[settings] fetchModels 忽略未知 providerId: ${pid}`);
      return;
    }
    modelLoadingMap.value[pid] = true;
    try {
      const res = await fetch(`/api/config/models?providerId=${encodeURIComponent(pid)}`, {
        headers: { ...getAuthHeaders() },
      });
      if (res.ok) {
        const data = await res.json();
        updateProvider(pid, { models: data.models || [] });
      } else if (res.status === 404) {
        console.warn(`[settings] /api/config/models 返回 404，provider 未配置: ${pid}`);
      }
    } catch (e) {
      console.warn(`[settings] 拉取模型列表失败: ${pid}`, e);
      // 静默兜底：保留已有缓存（provider.models 不变）
    } finally {
      modelLoadingMap.value[pid] = false;
    }
  }

  /** 切换模型（更新 provider.model） */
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
    modelLoadingMap,
    isModelLoading,
    loadFromServer,
    saveToServer,
    openSettings,
    closeSettings,
    toggleSettings,
    applyTheme,
    applyFontSize,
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
