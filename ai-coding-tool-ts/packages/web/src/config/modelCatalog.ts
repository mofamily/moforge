/**
 * 模型介绍目录（本地静态目录，不依赖远端 /v1/models 返回的描述）。
 *
 * 远端 OpenAI 兼容的 /v1/models 通常只返回模型 id，没有简介；本目录为已知模型
 * 补齐「人话」介绍、上下文窗口、厂商、能力标签，供：
 *  - ModelSelector 美化下拉（名称 + 简介 + 上下文窗口徽标）；
 *  - ContextUsageBar 计算上下文占用占比（totalTokens / contextWindow）。
 *
 * 说明：远端未知模型（如用户自建 Ollama 模型）走启发式兜底，保证选择器永远有可读文案。
 */

export interface ModelInfo {
  /** 模型 id（与远端 /v1/models 返回的 id 对齐） */
  id: string;
  /** 展示名（比裸 id 更易读） */
  name: string;
  /** 一句话简介（人话介绍，对标第三方 Agent 的模型卡片） */
  description: string;
  /** 真实简介：仅本地目录命中的已知模型有值；启发式/未知兜底不携带。
   *  UI（ModelSelector）据此决定是否渲染简介行——避免「暂无本地简介」占位文案刷屏。(#52) */
  blurb?: string;
  /** 上下文窗口上限（token），用于上下文占比进度条 */
  contextWindow: number;
  /** 厂商 / 系列 */
  vendor: string;
  /** 能力标签（编码 / 推理 / 视觉 / 中文 等） */
  tags: string[];
  /** 是否支持图像输入（多模态） */
  vision: boolean;
  /** 可选：上下文窗口档位（token）。部分模型（如 Claude/Gemini）支持在多个窗口档位间切换。
   *  数组按由低到高排序；resolveContextWindow 会根据 tier 下标取对应档位。 */
  contextTiers?: number[];
}

/** 已知模型的静态目录（key 统一小写，便于不区分大小写命中） */
const CATALOG: Record<string, Omit<ModelInfo, "id">> = {
  // —— DeepSeek ——
  "deepseek-chat": {
    name: "DeepSeek Chat (V3)",
    description: "DeepSeek 通用对话模型，编码与中文能力强、性价比高，适合日常编程助手与问答。",
    contextWindow: 64000,
    vendor: "DeepSeek",
    tags: ["通用", "编码", "中文"],
    vision: false,
  },
  "deepseek-reasoner": {
    name: "DeepSeek Reasoner (R1)",
    description: "DeepSeek 推理模型，擅长复杂逻辑、数学与多步规划，思考过程更长、回答更严谨。",
    contextWindow: 64000,
    vendor: "DeepSeek",
    tags: ["推理", "数学", "规划"],
    vision: false,
  },
  "deepseek-coder": {
    name: "DeepSeek Coder",
    description: "DeepSeek 代码专用模型，补全与仓库级理解见长，适合纯编码场景。",
    contextWindow: 32000,
    vendor: "DeepSeek",
    tags: ["编码", "补全"],
    vision: false,
  },
  // —— 通义千问 Qwen ——
  "qwen-plus": {
    name: "通义千问 Plus",
    description: "阿里通义千问中端模型，能力均衡、价格适中，中文与工具调用表现稳定。",
    contextWindow: 128000,
    vendor: "阿里云",
    tags: ["通用", "中文", "长上下文"],
    vision: false,
  },
  "qwen-turbo": {
    name: "通义千问 Turbo",
    description: "通义千问轻量模型，速度快、成本低，适合简单问答与高频调用。",
    contextWindow: 1000000,
    vendor: "阿里云",
    tags: ["轻量", "高速", "中文"],
    vision: false,
  },
  "qwen-max": {
    name: "通义千问 Max",
    description: "通义千问旗舰模型，综合能力强，复杂任务与 agent 编排表现更佳。",
    contextWindow: 128000,
    vendor: "阿里云",
    tags: ["通用", "旗舰", "中文"],
    vision: false,
  },
  // #112：qwen3.8-max 此前不在目录 → 分母命中兜底 32000，出现「55k / 32k」>100% 的误报口径。
  // 窗口与 qwen-max 家族对齐为 128k（保守值，宁可早折叠不溢出）；
  // 如厂商实际窗口不同，在厂商设置用 contextWindowOverride 精确校正。
  // #139：qwen3.8 家族兜底条目——qwen3.8-* 任意快照 id 经前缀匹配命中此条目（128k，家族对齐）
  "qwen3.8": {
    name: "通义千问 3.8（家族）",
    description: "通义千问 3.8 家族兜底条目：未单独收录的 qwen3.8-* 快照 id 按此窗口与能力处理。",
    contextWindow: 128000,
    vendor: "阿里云",
    tags: ["通用", "家族兜底", "中文"],
    vision: false,
  },
  "qwen3.8-max": {
    name: "通义千问 3.8 Max",
    description: "通义千问 3.8 旗舰模型，复杂任务与 agent 编排表现更佳。",
    contextWindow: 128000,
    vendor: "阿里云",
    tags: ["通用", "旗舰", "中文"],
    vision: false,
  },
  // #116：qwen3.8-max-0902（带日期快照后缀的同一家族）此前也不在目录 → 兜底 32000；
  // model_meta 实证该 id 已以兜底值落库。窗口与 qwen3.8-max 对齐 128k，必要时 override 校正。
  "qwen3.8-max-0902": {
    name: "通义千问 3.8 Max (0902)",
    description: "通义千问 3.8 旗舰快照版本，能力与主版本一致。",
    contextWindow: 128000,
    vendor: "阿里云",
    tags: ["通用", "旗舰", "中文"],
    vision: false,
  },
  // #132：qwen3.8-2.4t-a95b（DashScope 实际下发的快照 id）此前不在目录 → 前端分母兜底 32000、
  // 后端 contextBudget 28800 同错——出现「47k/32k 满格却不压缩」的口径分裂。补 128k（家族对齐）后：
  // 分母 128k（47k≈37% 健康）、后端压缩阈值同步抬升，前后端口径一致。
  "qwen3.8-2.4t-a95b": {
    name: "通义千问 3.8 Max (2.4t)",
    description: "通义千问 3.8 旗舰快照版本，能力与主版本一致。",
    contextWindow: 128000,
    vendor: "阿里云",
    tags: ["通用", "旗舰", "中文"],
    vision: false,
  },
  "qwen-long": {
    name: "通义千问 Long",
    description: "超长上下文版本，专长为百万字级文档理解与检索问答。",
    contextWindow: 1000000,
    vendor: "阿里云",
    tags: ["长上下文", "文档", "中文"],
    vision: false,
  },
  "qwen-vl-plus": {
    name: "通义千问 VL Plus",
    description: "通义千问视觉语言模型，支持图片理解、图表识别与多模态对话。",
    contextWindow: 32000,
    vendor: "阿里云",
    tags: ["视觉", "多模态", "中文"],
    vision: true,
  },
  "qwen2.5-vl": {
    name: "Qwen2.5-VL",
    description: "通义千问开源视觉语言模型，支持图像/视频理解与视觉定位。",
    contextWindow: 32000,
    vendor: "阿里云",
    tags: ["视觉", "多模态", "开源"],
    vision: true,
  },
  // —— OpenAI ——
  "gpt-4o": {
    name: "GPT-4o",
    description: "OpenAI 旗舰多模态模型，文本/图像/语音统一，通用与工具调用极强。",
    contextWindow: 128000,
    vendor: "OpenAI",
    tags: ["通用", "多模态", "工具调用"],
    vision: true,
  },
  "gpt-4o-mini": {
    name: "GPT-4o mini",
    description: "OpenAI 轻量多模态模型，成本低、延迟小，适合高频简单任务。",
    contextWindow: 128000,
    vendor: "OpenAI",
    tags: ["轻量", "多模态", "高速"],
    vision: true,
  },
  "gpt-4-turbo": {
    name: "GPT-4 Turbo",
    description: "OpenAI 上代旗舰，长上下文与强推理，适合复杂分析。",
    contextWindow: 128000,
    vendor: "OpenAI",
    tags: ["通用", "推理", "长上下文"],
    vision: false,
  },
  "o1": {
    name: "OpenAI o1",
    description: "OpenAI 推理模型，内置长链思考，擅长科研、数学与代码难题。",
    contextWindow: 200000,
    vendor: "OpenAI",
    tags: ["推理", "数学", "科研"],
    vision: false,
  },
  "o3-mini": {
    name: "OpenAI o3-mini",
    description: "OpenAI 轻量推理模型，性价比高的 STEM 与代码推理。",
    contextWindow: 200000,
    vendor: "OpenAI",
    tags: ["推理", "代码", "STEM"],
    vision: false,
  },
  // —— Anthropic Claude ——
  "claude-3-5-sonnet": {
    name: "Claude 3.5 Sonnet",
    description: "Anthropic 主力模型，编码与长文档理解出色，agent 工作流表现稳定。",
    contextWindow: 200000,
    contextTiers: [200000, 1000000],
    vendor: "Anthropic",
    tags: ["通用", "编码", "长文档"],
    vision: true,
  },
  "claude-3-opus": {
    name: "Claude 3 Opus",
    description: "Anthropic 旗舰模型，深度推理与写作质量高，适合复杂任务。",
    contextWindow: 200000,
    contextTiers: [200000, 1000000],
    vendor: "Anthropic",
    tags: ["通用", "推理", "写作"],
    vision: true,
  },
  "claude-3-haiku": {
    name: "Claude 3 Haiku",
    description: "Anthropic 轻量模型，速度与成本最优，适合简单任务。",
    contextWindow: 200000,
    contextTiers: [200000, 1000000],
    vendor: "Anthropic",
    tags: ["轻量", "高速", "低成本"],
    vision: true,
  },
  "claude-sonnet-4": {
    name: "Claude Sonnet 4",
    description: "Anthropic 新一代主力模型，编码与 agent 能力更强、上下文更长。",
    contextWindow: 200000,
    contextTiers: [200000, 1000000],
    vendor: "Anthropic",
    tags: ["通用", "编码", "agent"],
    vision: true,
  },
  // —— 智谱 GLM ——
  "glm-4": {
    name: "智谱 GLM-4",
    description: "智谱 AI 通用大模型，中文与工具调用均衡，支持长上下文。",
    contextWindow: 128000,
    vendor: "智谱 AI",
    tags: ["通用", "中文", "工具调用"],
    vision: false,
  },
  "glm-4-plus": {
    name: "智谱 GLM-4 Plus",
    description: "智谱 GLM-4 增强版，综合能力与长上下文进一步升级。",
    contextWindow: 128000,
    vendor: "智谱 AI",
    tags: ["通用", "旗舰", "中文"],
    vision: false,
  },
  "glm-4v": {
    name: "智谱 GLM-4V",
    description: "智谱视觉模型，支持图像理解与多模态对话。",
    contextWindow: 32000,
    vendor: "智谱 AI",
    tags: ["视觉", "多模态", "中文"],
    vision: true,
  },
  // —— Google Gemini ——
  "gemini-1.5-pro": {
    name: "Gemini 1.5 Pro",
    description: "Google 旗舰多模态模型，超长上下文，文档/视频理解见长。",
    contextWindow: 1000000,
    contextTiers: [1000000, 2000000],
    vendor: "Google",
    tags: ["多模态", "长上下文", "文档"],
    vision: true,
  },
  "gemini-1.5-flash": {
    name: "Gemini 1.5 Flash",
    description: "Google 轻量多模态模型，速度快、成本低，适合高频调用。",
    contextWindow: 1000000,
    contextTiers: [1000000, 2000000],
    vendor: "Google",
    tags: ["轻量", "多模态", "高速"],
    vision: true,
  },
  "gemini-2.0-flash": {
    name: "Gemini 2.0 Flash",
    description: "Google 新一代轻量多模态模型，推理与速度兼顾。",
    contextWindow: 1000000,
    contextTiers: [1000000, 2000000],
    vendor: "Google",
    tags: ["轻量", "多模态", "高速"],
    vision: true,
  },
  // —— Kimi / Moonshot ——
  "moonshot-v1-8k": {
    name: "Kimi (Moonshot) 8K",
    description: "月之暗面 Kimi 模型，中文长文本理解强，适合文档问答。",
    contextWindow: 8000,
    vendor: "Moonshot",
    tags: ["中文", "长文本"],
    vision: false,
  },
  "moonshot-v1-128k": {
    name: "Kimi (Moonshot) 128K",
    description: "月之暗面 Kimi 长上下文版，超长文档与代码库理解。",
    contextWindow: 128000,
    vendor: "Moonshot",
    tags: ["中文", "长上下文", "文档"],
    vision: false,
  },
  "kimi-k2": {
    name: "Kimi K2",
    description: "月之暗面新一代大模型，编码与 agent 能力突出。",
    contextWindow: 128000,
    vendor: "Moonshot",
    tags: ["通用", "编码", "agent"],
    vision: false,
  },
};

/** 未知模型的兜底上下文窗口（保守值，避免进度条失真） */
// #140：未知/未收录模型的兜底窗口 32k → 256k——32k 是 2023 年口径，现代旗舰普遍 128k~1M；
// 256k 取现代中位数偏保守档。溢出保护仍有三层兜底：校准因子 EMA（实测/估算自适应）、
// measured 实测优先显示、API 超窗报错兜底；主流模型已由目录/家族/覆盖三层精确覆盖。
export const DEFAULT_CONTEXT_WINDOW = 262144;

/**
 * 按 id 命中模型介绍；未命中时走启发式兜底（厂商前缀 / 视觉关键词 / 本地模型）。
 *
 * @param id 模型 id（远端返回的原始 id）
 * @param fallbackName 可选展示名（远端给的 name），命中目录时覆盖为更可读的 name
 */
/**
 * #139：家族前缀匹配——厂商快照/日期后缀的模型 id（qwen3.8-max → qwen3.8-max-0902 → qwen3.8-2.4t-a95b…）
 * 演进频繁，逐个补目录不可持续。未精确命中时按「- 分段递减前缀」收敛查目录
 *（qwen3.8-2.4t-a95b → qwen3.8-2.4t → qwen3.8），命中家族条目即继承其窗口/厂商/能力信息。
 */
function matchByFamily(key: string): Omit<ModelInfo, "id"> | null {
  if (!key) return null;
  const parts = key.split("-");
  for (let take = parts.length - 1; take >= 1; take--) {
    const prefix = parts.slice(0, take).join("-");
    const hit = CATALOG[prefix];
    if (hit) return hit;
  }
  return null;
}

/** 从可读模型名嗅探厂商（部分 provider 的 id 不含厂商线索，但 name 含） */
function sniffVendorFromName(name: string): string | null {
  const n = (name || "").toLowerCase();
  if (!n) return null;
  if (/通义|千问|qwen|qwq|dashscope|tongyi/.test(n)) return "阿里云";
  if (/deepseek/.test(n)) return "DeepSeek";
  if (/gpt|chatgpt|openai/.test(n)) return "OpenAI";
  if (/claude|anthropic/.test(n)) return "Anthropic";
  if (/gemini|bard/.test(n)) return "Google";
  if (/kimi|moonshot/.test(n)) return "Moonshot";
  if (/glm|智谱|zhipu/.test(n)) return "智谱 AI";
  if (/ernie|文心|百度|baidu/.test(n)) return "百度";
  if (/yi-|零一|01\.ai/.test(n)) return "零一万物";
  if (/minimax|abab/.test(n)) return "MiniMax";
  if (/doubao|豆包|字节/.test(n)) return "字节跳动";
  if (/hunyuan|混元|腾讯|tencent/.test(n)) return "腾讯";
  if (/step|阶跃/.test(n)) return "阶跃星辰";
  return null;
}

export function describeModel(id: string, fallbackName?: string): ModelInfo {
  const key = (id || "").toLowerCase();
  const hit = CATALOG[key];
  if (hit) {
    return { id, ...hit, blurb: hit.description };
  }

  // #139：家族前缀命中——继承家族条目；id 自带视觉关键词（-vl/vision 等）时覆盖 vision 判定
  const family = matchByFamily(key);
  if (family) {
    const vision = /vl|vision|4v|-vl$/i.test(key) ? true : family.vision;
    // #160：关键修复——家族占位名（如「通义千问 3.8（家族）」）绝不可作为下拉 label，
    // 否则用户选 qwen3.8-2.4t-a95b 却看到家族占位名。label 永远优先真实 id；
    // 仅在远端下发可读名(fallbackName)时展示之。其余元信息（窗口/厂商/能力）继承家族。
    const isPlaceholder = /（家族）/i.test(family.name || "");
    return {
      id,
      name: fallbackName || id,
      description: isPlaceholder
        ? `通义千问 3.8 家族模型（${id}），按家族窗口与能力处理。`
        : family.description,
      contextWindow: family.contextWindow,
      vendor: family.vendor,
      tags: family.tags,
      vision,
      blurb: isPlaceholder ? undefined : family.description,
    };
  }

  // 启发式：厂商前缀命中
  const vendorRules: Array<{ test: RegExp; vendor: string; vision: boolean }> = [
    { test: /deepseek/, vendor: "DeepSeek", vision: false },
    { test: /qwen|qwq|tongyi/, vendor: "阿里云", vision: /vl|vision|-vl$/i.test(id) },
    { test: /gpt|o1|o3|chatgpt/, vendor: "OpenAI", vision: /4o|o1|o3/i.test(id) },
    { test: /claude/, vendor: "Anthropic", vision: true },
    { test: /glm/, vendor: "智谱 AI", vision: /v$|vl|vision/i.test(id) },
    { test: /gemini|bard/, vendor: "Google", vision: true },
    { test: /kimi|moonshot/, vendor: "Moonshot", vision: false },
    { test: /hunyuan|腾讯|tencent/, vendor: "腾讯", vision: false },
    { test: /baidu|ernie|文心/, vendor: "百度", vision: false },
    { test: /yi-|01\.ai|零一/, vendor: "零一万物", vision: false },
    { test: /minimax|abab/, vendor: "MiniMax", vision: false },
    { test: /doubao|豆包|字节/, vendor: "字节跳动", vision: false },
    { test: /step|阶跃/, vendor: "阶跃星辰", vision: false },
  ];
  const rule = vendorRules.find((r) => r.test.test(key));

  if (rule) {
    const vision = rule.vision || /vl|vision|4v|4o|claude|gemini|qwen-?vl|glm-?4v|internvl|pixtral|llava|minicpm-?v/i.test(key);
    return {
      id,
      name: fallbackName || id,
      description: `由 ${rule.vendor} 提供的模型${vision ? "（支持图像输入）" : ""}，暂无本地简介，可在设置中替换为已知模型以获得详细介绍。`,
      contextWindow: DEFAULT_CONTEXT_WINDOW,
      vendor: rule.vendor,
      tags: vision ? ["多模态"] : ["通用"],
      vision,
    };
  }

  // 本地模型（Ollama / 其他本地推理）：id 通常即模型名
  if (/^\w[\w.:-]*$/.test(id) && !id.includes(".") && id.length > 0) {
    return {
      id,
      name: fallbackName || id,
      description: "本地运行的模型（Ollama 等），数据不出本机，适合隐私场景；具体能力取决于所拉取的模型权重。",
      contextWindow: DEFAULT_CONTEXT_WINDOW,
      vendor: "本地",
      tags: ["本地", "隐私"],
      vision: /vl|vision|llava|minicpm/i.test(id),
    };
  }

  // 用远端可读名兜底嗅探厂商（部分 provider 的 id 不含厂商线索，但 name 含）
  if (fallbackName) {
    const v = sniffVendorFromName(fallbackName);
    if (v) {
      const vision =
        /vl|vision|4v|4o|claude|gemini|qwen-?vl|glm-?4v|internvl|pixtral|llava|minicpm-?v/i.test(fallbackName);
      return {
        id,
        name: fallbackName,
        description: `由 ${v} 提供的模型，暂无本地简介，可在设置中替换为已知模型以获得详细介绍。`,
        contextWindow: DEFAULT_CONTEXT_WINDOW,
        vendor: v,
        tags: vision ? ["多模态"] : ["通用"],
        vision,
      };
    }
  }

  // 完全未知：给中性兜底（厂商标「未知」，UI 会隐藏该误导徽章）
  return {
    id,
    name: fallbackName || id,
    description: "未知模型，暂无本地简介。",
    contextWindow: DEFAULT_CONTEXT_WINDOW,
    vendor: "未知",
    tags: ["通用"],
    vision: false,
  };
}

/**
 * 取模型上下文窗口（token 上限），供上下文占比进度条使用。
 * 未知模型返回保守默认值，避免进度条失真。
 */
export function getContextWindow(id: string): number {
  return describeModel(id).contextWindow;
}

/**
 * 运行期从 provider /v1/models 拉取到的真实上下文窗口（provider 返回 context_length 时填充）。
 * 优先级高于静态目录，使未知/自建模型也能获得准确窗口，无需手填。
 */
const runtimeContextWindows = new Map<string, number>();

/** 记录某模型运行期获取到的真实上下文窗口（由前端 fetchModels 缓存调用）。 */
export function setRuntimeContextWindow(id: string, n?: number): void {
  if (id && n && n > 0) runtimeContextWindows.set(id.toLowerCase(), n);
}

/** 取模型支持的上下文窗口档位（如 Claude 200k/1M、Gemini 1M/2M）；无多档返回 null。 */
export function getContextTiers(id: string): number[] | null {
  // #49 防御：id 可能为 undefined（localStorage/后端旧配置里的厂商缺 model 字段，
  // 经 SettingsModelTab.effectiveWindowOf 直接传入）。与 describeModel 的 (id || "") 同口径。
  // #139：精确未命中时走家族前缀匹配（多档窗口随家族继承）
  const entry = id ? CATALOG[id.toLowerCase()] ?? matchByFamily(id.toLowerCase()) : undefined;
  const t = entry?.contextTiers;
  return t && t.length ? t : null;
}

/**
 * 解析「有效上下文窗口」——覆盖 > 档位 > 运行期真实值 > 静态目录 > 兜底默认值。
 *
 * 这是 Q2/Q3 的核心：此前显示分母只用静态目录、且与实际预算(maxContextTokens)脱节；
 * 现在统一由本函数给出「当前应展示、且应驱动裁剪预算」的窗口值。
 *
 * @param id 模型 id
 * @param opts.override 用户在设置面板手动填写的覆盖值（最高优先）
 * @param opts.tier 选中的档位下标（指向 getContextTiers 返回的数组）
 */
export function resolveContextWindow(
  id: string,
  opts?: { override?: number; tier?: number },
): number {
  // #150：override 单位启发——用户按「k」心智填 128（意为 128k），此前直接当 128 token
  // 导致分母显示「128」无 k、裁剪预算 115 token 的灾难口径。规则：字符串带 k/M 后缀按后缀解析；
  // 纯数字 <10000 视为 k 单位（×1000）；>=10000 视为 token 原值。
  if (opts?.override) {
    const raw = opts.override as unknown;
    if (typeof raw === "string") {
      const mm = raw.trim().match(/^(\d+(?:\.\d+)?)\s*([kKmM])?$/);
      if (mm) {
        const n = Number(mm[1]);
        const unit = (mm[2] || "").toLowerCase();
        if (unit === "m") return Math.floor(n * 1_000_000);
        if (unit === "k") return Math.floor(n * 1000);
        return n < 10000 ? Math.floor(n * 1000) : Math.floor(n);
      }
    }
    const n = Number(raw);
    if (n > 0) return n < 10000 ? Math.floor(n * 1000) : Math.floor(n);
  }
  const tiers = getContextTiers(id);
  if (tiers && tiers.length) {
    const idx = Math.min(Math.max(opts?.tier ?? 0, 0), tiers.length - 1);
    return tiers[idx];
  }
  // #49 防御：id 为空时跳过 runtime 查找（同 getContextTiers 口径），直接走目录默认值。
  const rt = id ? runtimeContextWindows.get(id.toLowerCase()) : undefined;
  if (rt) return rt;
  // #139：runtime 家族回退——同家族其他快照的实测窗口（最长前缀）作为兜底
  if (id) {
    const key = id.toLowerCase();
    let best: { len: number; v: number } | null = null;
    for (const [k, v] of runtimeContextWindows) {
      if (key.startsWith(k) && (!best || k.length > best.len)) best = { len: k.length, v };
    }
    if (best) return best.v;
  }
  return getContextWindow(id);
}

/** 把 token 数格式化为可读文案（如 1.2k / 64k / 1.0M） */
export function formatTokens(n: number): string {
  if (!n || n <= 0) return "0";
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1000) return `${(n / 1000).toFixed(n >= 10_000 ? 0 : 1)}k`;
  return `${n}`;
}
