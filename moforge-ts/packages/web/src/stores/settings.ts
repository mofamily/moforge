/**
 * Settings。
 *
 * 导出符号：useSettingsStore。
 */
import { defineStore } from "pinia";


import { ref, computed, watch } from "vue";


import { ElMessageBox } from "element-plus";


import { getAuthHeaders } from "../api/auth";


import {
  resolveContextWindow,
  setRuntimeContextWindow,
  setOfficialModelMeta,
  setContextWindowFallback,
  getOfficialModelMeta,
  getContextWindowFallbackTiers,
  getContextWindowSource,
  type OfficialWindowMeta,
} from "../config/modelCatalog";





/**


 * 单个模型提供商的配置项（前端设置面板使用，与后端 ProviderConfig 对应）。


 */


import type { ProviderConfig, ModelOption, EmbeddingConfig, AppSettings } from "./settings-types";

export type { ProviderConfig, ModelOption, EmbeddingConfig, AppSettings } from "./settings-types";

/**
 * #221：保存后生效（save-mode）的配置键白名单——单一事实源。
 * 这些项编辑时只写入草稿层 draft，点「保存」才合并进已提交层 settings 并落盘；
 * 其余项（外观 / 历史加载 / 系统通知 / 模型厂商 / 执行模式）为即时生效，直接改 settings + saveToServer。
 * 消费者（useAgent 发送载荷、core 热更新、contextBudget）始终读 settings（已提交层），
 * 故未保存的草稿不影响实际行为，真正做到「保存后生效」。
 */
const SAVE_MODE_KEYS = [
  "maxTurns",
  "summaryMaxTokens",
  "toolTimeout",
  "maxContextTokens",
  "permissionPreset",
  "supervision",
  "interruptTimeoutMs",
  "interruptTimeoutAction",
  "toolPermissions",
  "embedding",
  // 审查 P0：会话内模型切换策略必须走保存后生效；不在白名单则写 draft 后永不提交，UI 永远读默认值。
  "modelSwitchPolicy",
  // #1210：请求体预览上限——构造期固化进 AgentLoop，改后需重建实例（进 cacheKey）
  "traceBodyPreviewMaxChars",
] as const;

/** 草稿层类型：仅含 save-mode 键（AppSettings 的子集）。 */
export type SettingsDraft = Pick<AppSettings, (typeof SAVE_MODE_KEYS)[number]>;

/** 深拷贝（仅处理 JSON 安全的纯对象 / 数组 / 原始值，保留 undefined 键），用于草稿与已提交层引用隔离。 */
function deepClone<T>(value: T): T {
  if (value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map((item) => deepClone(item)) as unknown as T;
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(value as Record<string, unknown>)) {
    out[key] = deepClone((value as Record<string, unknown>)[key]);
  }
  return out as T;
}

/** 深比较（键序无关；缺失键与 undefined 视为相等），用于脏检测。 */
function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((item, i) => deepEqual(item, b[i]));
  }
  const ao = a as Record<string, unknown>;
  const bo = b as Record<string, unknown>;
  const keys = new Set([...Object.keys(ao), ...Object.keys(bo)]);
  for (const key of keys) {
    if (!deepEqual(ao[key], bo[key])) return false;
  }
  return true;
}




/**


 * 单个可选模型（厂商二级结构中的「模型」一层）。


 */





/**


 * 语义检索（Embedding）独立配置：与对话模型解耦，可单独指定 Embedding Provider / 模型 / baseURL / apiKey / 维度（#72）。


 * 仅当 enabled=true 且 baseURL 合法时，后端用此配置构造向量化器；否则回退对话 provider 或降级关键词检索。


 * 注意：baseURL 为 API 根地址（OpenAIEmbeddingProvider 会自动拼接 /v1/embeddings），不要带末尾 /v1。


 */





/**


 * 应用设置：模型提供商、界面主题、执行策略等，持久化为单个配置对象。


 */





/**


 * 设置 Store — 维护模型提供商、主题、执行策略等用户偏好，并负责


 * 与 localStorage / 后端配置接口的读写同步。


 */


/**


 * 内置厂商出厂默认配置（与后端 config.ts defaultConfig、设置页种子对齐）。


 * 用于 normalizeProviders 在「缓存/磁盘把 baseURL 存成空」时回退默认值，


 * 避免旧数据覆盖掉代码里的默认值，导致设置页全部变空白、需手填。


 */


const BUILTIN_DEFAULTS: Record<string, ProviderConfig> = {


  deepseek: {


    id: "deepseek",


    name: "DeepSeek",


    baseURL: "https://api.deepseek.com/v1",


    apiKey: "",


    model: "deepseek-chat",


    description: "编程能力强，价格便宜",


  },


  qwen: {


    id: "qwen",


    name: "通义千问",


    baseURL: "https://dashscope.aliyuncs.com/compatible-mode/v1",


    apiKey: "",


    model: "qwen-plus",


    description: "中文能力强，性价比高",


  },


  "ollama-qwen": {


    id: "ollama-qwen",


    name: "Ollama 千问",


    baseURL: "http://localhost:11434/v1",


    apiKey: "ollama",


    model: "qwen2.5:7b",


    description: "本地运行，免费",


  },


  zhipu: {


    id: "zhipu",


    name: "智谱 GLM",


    baseURL: "https://open.bigmodel.cn/api/paas/v4",


    apiKey: "",


    model: "glm-4-flash",


    description: "国产大模型，免费额度",


  },


};





export const useSettingsStore = defineStore("settings", () => {


  const isOpen = ref(false);


  const initialized = ref(false);


  // P1：默认 UI 版本改为 V3 终态（index.html 入口现已指向 main-v3.ts；旧默认值 'v1' 会导致打开即见 V1 旧布局）


  /** #225 品牌收口：读新键；旧键有值则一次性迁移（写新删旧）后返回。localStorage 异常安全降级。 */
  function lsGetMigrated(newKey: string, legacyKey: string): string | null {
    try {
      const v = localStorage.getItem(newKey);
      if (v !== null) return v;
      const legacy = localStorage.getItem(legacyKey);
      if (legacy !== null) {
        localStorage.setItem(newKey, legacy);
        localStorage.removeItem(legacyKey);
        return legacy;
      }
    } catch { /* ignore */ }
    return null;
  }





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


    // #187：默认不限制轮次（0）。大任务常超过几十轮，硬上限只会在中途截断；
    // 安全兜底改为「连续失败熔断 + 停滞告警 + 停止任务」，用户仍可在设置里填具体轮数。
    maxTurns: 0,


    toolTimeout: 120,

    // #1209 审查：默认「下一条消息生效」——避免跨窗口模型在 Agent 循环中途换引擎导致上下文错配。
    modelSwitchPolicy: "next" as const,


    // #163：授权等待 10 分钟、超时按拒绝（与 core 旧硬编码一致，保持行为不变，但现在可改）


    interruptTimeoutMs: 600000,


    interruptTimeoutAction: "decline" as const,


    maxContextTokens: 8192,
    /** #197：接口取不到窗口时的全局统一兜底档位（默认 128k） */
    contextWindowFallback: 131072,

    /** #210：历史加载上限（消息/轨迹轮次/会话列表）；#213 默认由 20/20/50 统一调整为 30/30/30 */
    historyMessageLimit: 30,
    historyTraceLimit: 30,
    historySessionLimit: 30,

    /** #220：系统通知默认——总开关开、成功/失败都弹、仅后台弹（前台不打扰）。记录与弹窗解耦。 */
    notificationsEnabled: true,
    notifyOnSuccess: true,
    notifyOnFailure: true,
    notifyOnlyWhenBackground: true,


    // #187：轮末总结输出预算（token）；长报告可调高，0 视为未配置回落 8192
    summaryMaxTokens: 8192,

    // #1210：请求体轨迹预览上限（字符），默认 2MB（2097152）；0/非法回退默认
    traceBodyPreviewMaxChars: 2097152,


    execution: {


      mode: "auto",


    },


    permissionPreset: 'balanced',


    supervision: 'step',


    toolPermissions: {},


    embedding: {


      // #121-c：与后端 defaultConfig（#117）对齐——召回默认打开；


      // 未配置专用 embedding 时由运行时自动回退/自动配置（#119/#120）。


      enabled: true,


      provider: "openai",


      model: "text-embedding-3-small",


      baseURL: "https://api.openai.com",


      apiKey: "",


      dimension: 1536,


    },


  });





  const activeProvider = computed(() =>


    settings.value.providers.find((p) => p.id === settings.value.activeProvider)


  );





  const apiKey = computed(() => activeProvider.value?.apiKey || "");





  /**


   * 当前激活厂商的有效上下文窗口（token）。解析优先级（见 modelCatalog.resolveContextWindow）：


   *  1. 用户在设置里手动覆盖的窗口（contextWindowOverride）；


   *  2. 模型目录里声明的档位（contextTiers）按选中档位（contextWindowTier）取；


   *  3. 拉取模型时厂商返回的真实窗口（runtime 缓存，setRuntimeContextWindow）；


   *  4. 模型目录的静态默认窗口；


   *  5. 兜底 32000。


   */


  const effectiveContextWindow = computed(() =>


    resolveContextWindow(activeProvider.value?.model || "", {


      override: activeProvider.value?.contextWindowOverride,


      tier: activeProvider.value?.contextWindowTier,


    })


  );





  /** 实际驱动 core 裁剪/压缩阈值的上下文预算（token）。maxContextTokens 显式配置优先，否则取窗口的 90% */


  const contextBudget = computed(() => {


    const mc = settings.value.maxContextTokens;


    // #154：sanity 下限——maxContextTokens 低于 32768 一律视为误配置（core 旧默认 8192 残留 /
    // 用户按 k 心智填 128 等单位混淆），回落为「有效窗口 × 90%」并告警。
    // 实证教训：8192 的预算卡死导致 38 个工具定义占满后历史被裁空，Agent「失忆」（202 条历史不可见）。
    if (mc && mc > 0) {
      if (mc < 32768) {
        console.warn(`[settings] maxContextTokens=${mc} 低于下限 32768，按误配置回落为窗口 90%`);
        return Math.floor((effectiveContextWindow.value || 262144) * 0.9);
      }
      return mc;
    }


    return Math.floor((effectiveContextWindow.value || 262144) * 0.9);


  });

  // #197：模型窗口元数据「接口唯一权威」——启动时从 model_meta 表回灌接口值。
  // 已彻底移除「按静态目录 catalog 落库」：那是归类推断出来的默认值，与接口唯一权威冲突。
  const modelMeta = ref<OfficialWindowMeta[]>([]);
  const modelMetaStatus = ref({ available: false, count: 0, fetchedAt: "" });
  void (async () => {
    try {
      const res = await fetch("/api/config/model-meta", { headers: { ...getAuthHeaders() } });
      if (res.ok) {
        const rows = (await res.json()) as any[];
        const list: OfficialWindowMeta[] = (rows || [])
          .filter((r) => r && (r.source === "official" || r.source === "runtime") && Number(r.contextWindow) > 0)
          .map((r) => ({
            modelId: String(r.modelId),
            contextWindow: Number(r.contextWindow),
            maxInputTokens: r.maxInputTokens ?? null,
            maxOutputTokens: r.maxOutputTokens ?? null,
            maxReasoningTokens: r.maxReasoningTokens ?? null,
            reasoningMaxInputTokens: r.reasoningMaxInputTokens ?? null,
            reasoningMaxOutputTokens: r.reasoningMaxOutputTokens ?? null,
            name: r.name ?? null,
            provider: r.provider ?? null,
            source: (r.source === "official" ? "official" : "runtime") as "official" | "runtime",
            updatedAt: r.updatedAt,
          }));
        modelMeta.value = list;
        setOfficialModelMeta(list);
      }
    } catch { /* 回灌失败不影响启动 */ }
  })();

  // #197：统一兜底档位配置变化时同步到 modelCatalog（接口取不到时的唯一兜底）。
  watch(
    () => settings.value.contextWindowFallback,
    (n) => setContextWindowFallback(n),
    { immediate: true },
  );

  // #197：当前激活模型的接口元数据与窗口来源（供设置页 / 上下文条展示）。
  const activeModelMeta = computed(() => {
    const id = String(activeProvider.value?.model || "").trim();
    return id ? getOfficialModelMeta(id) : null;
  });
  const activeWindowSource = computed(() =>
    getContextWindowSource(String(activeProvider.value?.model || "").trim(), {
      override: activeProvider.value?.contextWindowOverride,
    }),
  );
  const contextWindowFallbackTiers = getContextWindowFallbackTiers();

  /** 修改全局统一兜底档位（接口取不到时才生效）并立即落盘。 */
  function setContextWindowFallbackValue(n: number) {
    const v = Number(n);
    settings.value.contextWindowFallback = v > 0 ? Math.round(v) : 131072;
    setContextWindowFallback(settings.value.contextWindowFallback);
    void saveToServer();
  }

  /** 强制绕过服务端 5 分钟缓存，重新拉官方接口元数据。 */
  function refreshModelMeta(providerId?: string) {
    return fetchModels(providerId, true);
  }





  /**


   * #50 厂商配置归一化：localStorage / 后端 config 里的旧数据可能缺字段


   * （如新增的 model/models/contextWindowTier 等），直接合并会让 providers 里的对象缺属性，


   * 下游 getContextTiers/resolveContextWindow 等收到 undefined 即崩（#49）。


   * 在加载入口统一补齐默认值，保证 ProviderConfig 所有必填字段恒存在。


   */


  function normalizeProviders(list: unknown): ProviderConfig[] {


    if (!Array.isArray(list)) return [];


    const out: ProviderConfig[] = [];


    const seen = new Set<string>();


    for (const raw of list as any[]) {


      const p = raw && typeof raw === "object" ? raw : {};


      const id = typeof p.id === "string" && p.id ? p.id : `unknown-${Date.now()}-${out.length}`;


      const seed = BUILTIN_DEFAULTS[id];


      if (seed) {


        out.push({


          id,


          name: p.name ? String(p.name) : seed.name,


          baseURL: p.baseURL && String(p.baseURL).trim() ? String(p.baseURL) : seed.baseURL,


          apiKey: typeof p.apiKey === "string" ? p.apiKey : seed.apiKey,

          keyConfigured: typeof p.keyConfigured === "boolean" ? p.keyConfigured : !!p.apiKey,


          model: p.model && String(p.model).trim() ? String(p.model) : seed.model,


          description: p.description ? String(p.description) : seed.description,


          models: Array.isArray(p.models) ? p.models : [],


          contextWindowOverride:


            typeof p.contextWindowOverride === "number" && p.contextWindowOverride > 0


              ? p.contextWindowOverride


              : undefined,


          contextWindowTier:


            typeof p.contextWindowTier === "number" && p.contextWindowTier >= 0


              ? p.contextWindowTier


              : undefined,


        });


      } else {


        out.push({


          id,


          name: typeof p.name === "string" ? p.name : id,


          baseURL: typeof p.baseURL === "string" ? p.baseURL : "",


          apiKey: typeof p.apiKey === "string" ? p.apiKey : "",

          keyConfigured: typeof p.keyConfigured === "boolean" ? p.keyConfigured : !!p.apiKey,


          model: typeof p.model === "string" ? p.model : "",


          description: typeof p.description === "string" ? p.description : undefined,


          models: Array.isArray(p.models) ? p.models : [],


          contextWindowOverride:


            typeof p.contextWindowOverride === "number" && p.contextWindowOverride > 0


              ? p.contextWindowOverride


              : undefined,


          contextWindowTier:


            typeof p.contextWindowTier === "number" && p.contextWindowTier >= 0


              ? p.contextWindowTier


              : undefined,


        });


      }


      seen.add(id);


    }


    for (const id of Object.keys(BUILTIN_DEFAULTS)) {


      if (!seen.has(id)) {


        const s = BUILTIN_DEFAULTS[id];


        out.push({ ...s, models: [] });


        seen.add(id);


      }


    }


    return out;


  }





  /** 启动时加载设置：先读 localStorage 缓存，再与后端配置合并，最后落盘并应用主题 */


/** P1-6：序列化待持久化配置时剥离明文 API Key，避免密钥以明文落盘到 localStorage；内存中的 apiKey 仍可用（来自用户录入或服务端）。 */


function stripApiKeysForStorage(s: AppSettings): AppSettings {


  return {


    ...s,


    providers: (s.providers || []).map((p) => ({ ...p, apiKey: "" })),


    embedding: s.embedding ? { ...s.embedding, apiKey: "" } : s.embedding,


    anysearch: s.anysearch ? { ...s.anysearch, apiKey: "" } : s.anysearch,


  };


}





/**
 * 从后端拉取最新设置并合并覆盖本地 store（启动时或手动刷新）。
 */
  async function loadFromServer() {


    // 优先从 localStorage 恢复（更快）


    try {


      // 品牌改名（2026-09-17）：存储键 aitool-config → mofang-config。


      // 首次启动做一次性迁移，避免用户已保存的 API Key / 厂商配置丢失。


      // #50 修复：原实现读的是同一个键 mofang-config，条件 `legacy && !getItem(同键)` 恒假 → 迁移从未执行过；


      // legacy 必须读旧键 aitool-config 才构成「旧→新」迁移。


      const legacy = localStorage.getItem("aitool-config");


      if (legacy && !localStorage.getItem("mofang-config")) {


        localStorage.setItem("mofang-config", legacy);


        localStorage.removeItem("aitool-config");


      }


      const cached = localStorage.getItem("mofang-config");


      if (cached) {


        const parsed = JSON.parse(cached);


        settings.value = { ...settings.value, ...parsed };


        // #50：合并后归一化 providers（旧数据可能缺 model/models 等字段）


        settings.value.providers = normalizeProviders(settings.value.providers);


        // #187：旧配置（缺 summaryMaxTokens 字段）里的 maxTurns=30 是「旧默认值 + 填 0 被吞」的产物，
        // 一次性迁移为 0（不限制）；用户仍可在设置页改回具体轮数。
        if (parsed.summaryMaxTokens === undefined && parsed.maxTurns === 30) {
          settings.value.maxTurns = 0;
        }


      }


    } catch { /* ignore */ }





    // 然后从服务端同步（可能更新）


    try {


      const res = await fetch("/api/config", { headers: { ...getAuthHeaders() } });


      if (res.ok) {


        const data = await res.json();


        settings.value = { ...settings.value, ...data };


        // #50：后端配置同样归一化，与 localStorage 路径同口径


        settings.value.providers = normalizeProviders(settings.value.providers);


        // #187：后端 config.json 里若还是旧默认 30（且没有新字段），同样按「不限」处理，
        // 否则 GET /api/config 会把上面刚迁移好的 0 覆盖回去。
        if (data.summaryMaxTokens === undefined && data.maxTurns === 30) {
          settings.value.maxTurns = 0;
        }


      }


    } catch (error) {
      // #222：打开设置会重读盘，GET 失败必须留痕（沿用内存/本地缓存），不再静默吞错。
      console.error("[settings] GET /api/config 失败，沿用内存/本地缓存", error);
    }





    // 同步完成后，实时拉取当前激活厂商的模型列表（二级结构：每厂商独立缓存，


    // 后端 config 不含 models 字段，必须由前端拉 /api/config/models 填充）。


    fetchModels();

    // #99：前端永不明文持有真实 API Key。服务端 GET 返回脱敏掩码，此处清空内存掩码串，
    // 避免输入框把「****994@」当已填值展示；真实密钥由服务端按 providerId 解析。
    for (const p of settings.value.providers) {
      p.apiKey = "";
    }
    if (settings.value.embedding) {
      settings.value.embedding.apiKey = "";
    }


    // #161：anysearch key 同样不驻留内存明文（GET 已脱敏），仅保留 keyConfigured 标记
    if (settings.value.anysearch) {
      settings.value.anysearch.apiKey = "";
    }





    applyTheme();


    applyFontSize();


    try {


      localStorage.setItem("mofang-config", JSON.stringify(stripApiKeysForStorage(settings.value)));


    } catch { /* ignore */ }


    initialized.value = true;


  }





  /** 将当前设置写入 localStorage 并同步到后端配置接口 */


  /** 落盘当前已提交层。返回是否成功（HTTP 2xx 且无网络错误）；失败时 console.error 留痕，
   *  调用方据此决定提示——commitDraft 失败会回滚并 throw，即时项 fire-and-forget 仅记录日志。 */
  async function saveToServer(): Promise<boolean> {
    try {
      localStorage.setItem("mofang-config", JSON.stringify(stripApiKeysForStorage(settings.value)));
    } catch (error) {
      console.error("[settings] localStorage 写入失败", error);
    }
    try {
      const res = await fetch("/api/config", {
        method: "PUT",
        headers: { "Content-Type": "application/json", ...getAuthHeaders() },
        body: JSON.stringify(settings.value),
      });
      if (!res.ok) {
        console.error(`[settings] PUT /api/config 失败：HTTP ${res.status}`);
        return false;
      }
      return true;
    } catch (error) {
      console.error("[settings] PUT /api/config 网络错误", error);
      return false;
    }
  }





  // ===== #221：草稿层（save-mode 配置「保存后生效」）=====
  // settings.value = 已提交层（生效配置，消费者只读它）；draft = save-mode 子集的编辑副本。
  // 即时生效项直接改 settings + saveToServer，不碰 draft；save-mode 项只改 draft，
  // 点「保存」时 commitDraft 仅把 save-mode 键合并回 settings 再落盘——
  // 这样即时项的自动保存（整对象 PUT）不会把未确认的草稿一起冲掉，提交也不会覆盖即时项的改动。

  /** 从已提交层深拷贝 save-mode 子集，作为草稿（键以 SAVE_MODE_KEYS 为单一事实源）。 */
  function pickDraft(source: AppSettings): SettingsDraft {
    const src = source as unknown as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    for (const key of SAVE_MODE_KEYS) {
      out[key] = deepClone(src[key]);
    }
    return out as SettingsDraft;
  }

  /** 草稿层（save-mode 子集）。面板内 save-mode 编辑器绑定它，而非 settings。 */
  const draft = ref<SettingsDraft>(pickDraft(settings.value));

  /** 重置草稿基线 = 当前已提交层（面板打开 / 提交后 / 放弃时调用）。 */
  function initDraft() {
    draft.value = pickDraft(settings.value);
  }

  /** 放弃未保存草稿（回到已提交层）。 */
  function discardDraft() {
    initDraft();
  }

  /** 是否有未保存的 save-mode 改动（逐键深比较草稿 vs 已提交层）。 */
  const isDirty = computed(() => {
    const d = draft.value as unknown as Record<string, unknown>;
    const s = settings.value as unknown as Record<string, unknown>;
    return SAVE_MODE_KEYS.some((key) => !deepEqual(d[key], s[key]));
  });

  /** 待保存项数（脏键个数），用于按钮「N 项待保存」提示。 */
  const dirtyCount = computed(() => {
    const d = draft.value as unknown as Record<string, unknown>;
    const s = settings.value as unknown as Record<string, unknown>;
    return SAVE_MODE_KEYS.filter((key) => !deepEqual(d[key], s[key])).length;
  });

  /** 提交草稿：仅把 save-mode 键合并回已提交层 → 落盘 → 重置基线。不触碰即时项。
   *  落盘失败时回滚已提交层并 throw——避免「内存已生效但磁盘没存」的假成功（刷新即丢）。 */
  async function commitDraft() {
    const d = draft.value as unknown as Record<string, unknown>;
    const s = settings.value as unknown as Record<string, unknown>;
    const backup: Record<string, unknown> = {};
    for (const key of SAVE_MODE_KEYS) backup[key] = deepClone(s[key]);
    for (const key of SAVE_MODE_KEYS) s[key] = deepClone(d[key]);
    const ok = await saveToServer();
    if (!ok) {
      for (const key of SAVE_MODE_KEYS) s[key] = backup[key];
      throw new Error("配置落盘失败（PUT /api/config），已回滚未保存的改动");
    }
    initDraft();
  }

  /**
   * 语义检索专用保存（配置隔离，2026-12-12）：专用 PUT /api/config/embedding 落盘后，
   * 把结果同步进已提交层 settings.embedding 与草稿层 draft.embedding。
   * 只碰 embedding 键，绝不动 providers / activeProvider 等对话区配置。
   */
  async function applyEmbedding(embedding: any): Promise<void> {
    settings.value.embedding = deepClone(embedding);
    draft.value.embedding = deepClone(embedding);
    initDraft();
  }

  // #1213：语义检索 Embedding 模型列表状态（与对话厂商 fetchModels 完全隔离）
  const embeddingModels = ref<string[]>([]);
  const embeddingModelsLoading = ref(false);
  const embeddingModelsError = ref("");

  /**
   * 拉取语义检索 Embedding 可用模型列表（POST /api/config/embedding-models）。
   * 用 embedding 自己的 baseURL/apiKey（草稿层明文优先，掩码回退磁盘），
   * 不读 providers / activeProvider——与对话配置彻底隔离。
   */
  async function fetchEmbeddingModels(baseURL: string, apiKey: string, provider: string): Promise<void> {
    if (!String(baseURL || "").trim()) return;
    embeddingModelsLoading.value = true;
    embeddingModelsError.value = "";
    try {
      const res = await fetch("/api/config/embedding-models", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...getAuthHeaders() },
        body: JSON.stringify({ baseURL, apiKey, provider }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json() as { models?: string[]; error?: string };
      embeddingModels.value = Array.isArray(data.models) ? data.models : [];
      if (data.error) embeddingModelsError.value = data.error;
    } catch (e) {
      embeddingModels.value = [];
      embeddingModelsError.value = e instanceof Error ? e.message : String(e);
    } finally {
      embeddingModelsLoading.value = false;
    }
  }

  /** 待跳转的设置 tab（由外部调用 openSettings(tab) 设置，SettingsPanel 打开时消费） */


  const pendingTab = ref<string | null>(null);


  /** 打开设置面板；可传入期望直接跳转到的 tab id（如 'semantic'） */


  function openSettings(tab?: string) {


    if (tab) pendingTab.value = tab;


    isOpen.value = true;


  }


  /** 消费并清空待跳转 tab（SettingsPanel 打开时调用一次） */


  function consumePendingTab(): string | null {


    const t = pendingTab.value;


    pendingTab.value = null;


    return t;


  }


  /** 关闭设置面板。#221 复审补：脏关闭确认下沉到 store，使所有关闭路径（面板 X/遮罩、
   *  状态栏齿轮 toggle）统一受保护——此前齿轮直接翻转 isOpen 会绕过面板确认、静默丢弃草稿。
   *  有未保存的 save-mode 改动时先确认放弃；用户选「继续编辑」则保持打开。即时项已自动落盘，不受影响。 */
  async function closeSettings() {
    if (isDirty.value) {
      try {
        await ElMessageBox.confirm(
          "有未保存的「保存后生效」修改，关闭将放弃这些改动。",
          "放弃未保存的修改？",
          { confirmButtonText: "放弃并关闭", cancelButtonText: "继续编辑", type: "warning" },
        );
      } catch {
        return; // 用户选择「继续编辑」，保持面板打开
      }
      discardDraft();
    }
    isOpen.value = false;
  }


  /** 切换设置面板开关状态。关闭走 closeSettings（含脏确认），打开走 openSettings。 */
  function toggleSettings() {
    if (isOpen.value) void closeSettings();
    else openSettings();
  }





  /**


   * 将当前主题写入 <html data-theme>，并桥接 Element Plus 暗色主题所需的


   * <html class="dark">（Element Plus 暗色依赖 .dark 类而非 data-theme 属性）。


   * 持久化到 localStorage，供下次启动 initTheme 还原。


   * 新增 system 选项：根据系统偏好自动映射为 dark/light。


   */


  function applyThemeToDocument(effectiveTheme: "dark" | "light") {
    document.documentElement.setAttribute("data-theme", effectiveTheme);
    document.documentElement.classList.toggle("dark", effectiveTheme === "dark");
  }

  function applyTheme() {


    const storedTheme = settings.value.theme;


    // #123：system 模式判定优先级——server 直读的 Windows 注册表模式（真实系统）优先，


    // 浏览器 prefers-color-scheme 仅作探测失败时的兜底（浏览器可能不跟随系统）。


    const effectiveTheme =


      storedTheme === "system"


        ? systemThemeOverride.value ??


          (window.matchMedia?.("(prefers-color-scheme: dark)").matches ? "dark" : "light")


        : storedTheme;


    applyThemeToDocument(effectiveTheme);


    localStorage.setItem("mofang-theme", storedTheme);

    // 桌面端由 main 统一改变 nativeTheme；渲染层只提交三态选择，不直接猜系统颜色。
    const desktop = window.moforgeDesktop;
    if (desktop?.setTheme) {
      void desktop.setTheme(storedTheme).then((state) => {
        if (settings.value.theme === "system" && state.source === "system") {
          systemThemeOverride.value = state.effective;
          applyThemeToDocument(state.effective);
        }
      }).catch(() => { /* web 或旧 preload 无桌面桥时保持现有浏览器主题 */ });
    }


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





  /** 应用初始化主题：桌面端优先采用主进程已恢复的选择，否则回退本地保存值或 system。 */
  async function initTheme() {
    desktopThemeInitialized = false;


    const stored = lsGetMigrated("mofang-theme", "ai-tool-theme") as "dark" | "light" | "system" | null;
    const fallback = stored === "dark" || stored === "light" || stored === "system" ? stored : "system";
    const desktop = window.moforgeDesktop;
    if (desktop?.getThemeState) {
      try {
        const state = await desktop.getThemeState();
        settings.value.theme = state.source;
        if (state.source === "system") systemThemeOverride.value = state.effective;
      } catch {
        settings.value.theme = fallback;
      }
    } else {
      settings.value.theme = fallback;
    }


    watchDesktopTheme();


    applyTheme();
    desktopThemeInitialized = true;


    watchSystemTheme();


    void refreshSystemTheme();


  }





  /** #123：本机真实系统模式（server 直读 Windows 注册表）；null=未知，回退浏览器偏好。 */


  const systemThemeOverride = ref<"dark" | "light" | null>(null);





  /** #123：拉取本机真实系统模式；有变化时若处于 system 模式则即时重应用主题。 */


  async function refreshSystemTheme() {


    try {


      const res = await fetch("/api/system/theme", { headers: { ...getAuthHeaders() } });


      if (!res.ok) return;


      // #123 补：server 未重启（旧进程无此路由）时，未知路径会被 SPA fallback 兜底返回


      // index.html（HTTP 200 假成功）——必须校验 content-type 为 JSON 才采信，


      // 否则视为「探测不可用」，保持回退浏览器偏好（并在控制台留一条可发现的线索）。


      const ct = String(res.headers.get("content-type") || "");


      if (!ct.includes("application/json")) {


        console.warn("[settings] /api/system/theme 返回非 JSON（server 可能未重启，旧进程无此路由）——回退浏览器偏好判定");


        return;


      }


      const d = (await res.json()) as { theme?: string };


      const next = d?.theme === "dark" || d?.theme === "light" ? d.theme : null;


      if (next !== systemThemeOverride.value) {


        systemThemeOverride.value = next;


        if (settings.value.theme === "system") applyTheme();


      }


    } catch { /* 探测失败回退浏览器偏好 */ }


  }





  /**


   * #122：「跟随系统」实时监听——浏览器深浅色偏好（prefers-color-scheme）运行中发生变化


   *（Windows 深浅色切换 / 浏览器外观切换）时，system 模式下即时重应用主题。


   * 注意：判定源是浏览器偏好而非 Windows 设置本身——浏览器外观设为亮色时网页拿到的就是亮色。


   */


  let desktopThemeWatcherBound = false;
  let desktopThemeInitialized = false;

  /** 桌面主题变化以主进程为准；初始化期间先等待 getThemeState，避免本地默认值抢先覆盖。 */
  function watchDesktopTheme() {
    if (desktopThemeWatcherBound) return;
    const desktop = window.moforgeDesktop;
    if (!desktop?.onThemeChanged) return;
    desktopThemeWatcherBound = true;
    desktop.onThemeChanged((state) => {
      if (!desktopThemeInitialized) return;
      if (state.source !== settings.value.theme) {
        settings.value.theme = state.source;
        localStorage.setItem("mofang-theme", state.source);
      }
      if (state.source === "system") systemThemeOverride.value = state.effective;
      applyThemeToDocument(state.effective);
    });
  }

  let systemThemeWatcherBound = false;


  function watchSystemTheme() {


    if (systemThemeWatcherBound) return;


    systemThemeWatcherBound = true;


    const mql = window.matchMedia?.("(prefers-color-scheme: dark)");


    if (!mql) return;


    const handler = () => {


      if (settings.value.theme === "system") applyTheme();


    };


    if (typeof mql.addEventListener === "function") {


      mql.addEventListener("change", handler);


    } else if (typeof (mql as any).addListener === "function") {


      // 旧版 Safari/legacy Chromium 兼容


      (mql as any).addListener(handler);


    }


    // #123：真实系统模式轮询（server 直读注册表，server 侧 10s 缓存；30s 周期足够跟手）


    window.setInterval(() => {


      if (settings.value.theme === "system") void refreshSystemTheme();


    }, 30_000);


  }





  /** 以局部字段合并更新设置对象 */


  function updateSettings(partial: Partial<AppSettings>) {


    Object.assign(settings.value, partial);


  }





  /** 切换当前选中的模型提供商 */


  function setActiveProvider(id: string) {
    // #232 审核修正：此前只改内存、不落盘 —— 刷新页面后回退到服务端 config 里的旧 activeProvider，
    // #231/P03「一步切厂商」的成果直接丢失。补上落盘（与设置页 VendorConfigCard 的写法一致）。
    settings.value.activeProvider = id;
    // 换厂商后旧档位大概率不适用：交给 setReasoningEffort 的校验逻辑清掉
    setReasoningEffort(settings.value.reasoningEffort);
    void saveToServer();
  }

  /** 当前激活模型声明的思考强度档位（墨桥等接入方写入 reasoningEfforts；未声明 = 空） */
  const activeModelReasoningEfforts = computed<string[]>(() => {
    const provider = activeProvider.value;
    const model = String(provider?.model || "").trim();
    if (!provider || !model) return [];
    const entry = (provider.models || []).find((m) => m.id === model);
    return Array.isArray(entry?.reasoningEfforts) ? entry!.reasoningEfforts!.map(String) : [];
  });

  /** 设置思考强度档位：模型未声明档位或档位不在声明集合内时一律清空（保证下发值永远合法） */
  function setReasoningEffort(effort?: string) {
    const valid = activeModelReasoningEfforts.value;
    const next = effort && valid.includes(effort) ? effort : undefined;
    if (settings.value.reasoningEffort === next) return;
    settings.value.reasoningEffort = next;
    void saveToServer();
  }





  /** 按 id 局部更新某个提供商的配置字段 */


  function updateProvider(id: string, partial: Partial<ProviderConfig>) {


    const idx = settings.value.providers.findIndex((p) => p.id === id);


    if (idx !== -1) {


      const next = { ...settings.value.providers[idx], ...partial };
      // #99：用户录入了非空密钥即乐观标记为已配置，避免提交后仍需刷新页面才能发送
      if (typeof partial.apiKey === "string" && partial.apiKey.trim() !== "") {
        next.keyConfigured = true;
      }
      settings.value.providers[idx] = next;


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


  async function fetchModels(providerId?: string, force = false) {


    const pid = providerId || settings.value.activeProvider;


    if (!pid) return;


    const provider = settings.value.providers.find((p) => p.id === pid);


    if (!provider) {


      console.warn(`[settings] fetchModels 忽略未知 providerId: ${pid}`);


      return;


    }


    modelLoadingMap.value[pid] = true;


    try {


      const res = await fetch(`/api/config/models?providerId=${encodeURIComponent(pid)}${force ? "&refresh=1" : ""}`, {


        headers: { ...getAuthHeaders() },


      });


      if (res.ok) {


        const data = await res.json();


        const models = data.models || [];


        // #197：窗口元数据以接口为唯一权威——服务端已落库，前端只灌进解析缓存与展示状态。
        const metas: OfficialWindowMeta[] = [];
        for (const m of models) {
          const om = m.officialMeta;
          if (om && Number(om.contextWindow) > 0) {
            metas.push({ ...om, modelId: String(m.id).trim(), source: "official" });
          } else if (Number(m.contextLength) > 0) {
            // 兼容 /v1/models 真回传的 context_length：同为接口数据，source=runtime
            setRuntimeContextWindow(m.id, Number(m.contextLength));
            metas.push({ modelId: String(m.id).trim(), contextWindow: Number(m.contextLength), source: "runtime" });
          }
        }
        if (metas.length) {
          setOfficialModelMeta(metas);
          const merged = new Map(modelMeta.value.map((x) => [x.modelId.toLowerCase(), x]));
          for (const x of metas) merged.set(x.modelId.toLowerCase(), x);
          modelMeta.value = [...merged.values()];
        }
        if (data.meta) {
          modelMetaStatus.value = {
            available: !!data.meta.officialAvailable,
            count: Number(data.meta.officialCount) || 0,
            fetchedAt: String(data.meta.fetchedAt || ""),
          };
        }


        // #197：只把模型清单写进 provider.models（=config.json），不要把 officialMeta 快照一起落盘，
        // 否则几百个模型的接口元数据会把配置文件撑大；展示用的完整元数据在 modelMeta / model_meta 表里。
        updateProvider(pid, {
          models: (models as any[]).map((m) => ({
            id: String(m.id || "").trim(),
            name: m.name || String(m.id || "").trim(),
            isVision: !!m.isVision,
          })),
        });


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
      // #232 审核修正：同样补落盘，避免刷新后回退到旧模型。
      void saveToServer();
    }
  }





  return {


    isOpen,


    initialized,


    settings,


    activeProvider,


    apiKey,


    effectiveContextWindow,
    modelMeta,
    modelMetaStatus,
    activeModelMeta,
    activeWindowSource,
    contextWindowFallbackTiers,
    setContextWindowFallbackValue,
    refreshModelMeta,


    contextBudget,


    modelLoadingMap,


    isModelLoading,


    loadFromServer,


    saveToServer,


    openSettings,


    closeSettings,


    consumePendingTab,


    toggleSettings,


    applyTheme,


    applyFontSize,


    toggleTheme,


    initTheme,


    updateSettings,


    setActiveProvider,
    activeModelReasoningEfforts,
    setReasoningEffort,


    updateProvider,


    fetchModels,


    setActiveModel,

    // #221：草稿层（save-mode「保存后生效」）
    draft,
    initDraft,
    discardDraft,
    isDirty,
    dirtyCount,
    commitDraft,
    applyEmbedding,

    // #1213：语义检索 Embedding 模型列表（与对话厂商隔离）
    embeddingModels,
    embeddingModelsLoading,
    embeddingModelsError,
    fetchEmbeddingModels,

  };


});




