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
  /** 上下文窗口上限（token），用于上下文占比进度条 */
  contextWindow: number;
  /** 厂商 / 系列 */
  vendor: string;
  /** 能力标签（编码 / 推理 / 视觉 / 中文 等） */
  tags: string[];
  /** 是否支持图像输入（多模态） */
  vision: boolean;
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
    vendor: "Anthropic",
    tags: ["通用", "编码", "长文档"],
    vision: true,
  },
  "claude-3-opus": {
    name: "Claude 3 Opus",
    description: "Anthropic 旗舰模型，深度推理与写作质量高，适合复杂任务。",
    contextWindow: 200000,
    vendor: "Anthropic",
    tags: ["通用", "推理", "写作"],
    vision: true,
  },
  "claude-3-haiku": {
    name: "Claude 3 Haiku",
    description: "Anthropic 轻量模型，速度与成本最优，适合简单任务。",
    contextWindow: 200000,
    vendor: "Anthropic",
    tags: ["轻量", "高速", "低成本"],
    vision: true,
  },
  "claude-sonnet-4": {
    name: "Claude Sonnet 4",
    description: "Anthropic 新一代主力模型，编码与 agent 能力更强、上下文更长。",
    contextWindow: 200000,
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
    vendor: "Google",
    tags: ["多模态", "长上下文", "文档"],
    vision: true,
  },
  "gemini-1.5-flash": {
    name: "Gemini 1.5 Flash",
    description: "Google 轻量多模态模型，速度快、成本低，适合高频调用。",
    contextWindow: 1000000,
    vendor: "Google",
    tags: ["轻量", "多模态", "高速"],
    vision: true,
  },
  "gemini-2.0-flash": {
    name: "Gemini 2.0 Flash",
    description: "Google 新一代轻量多模态模型，推理与速度兼顾。",
    contextWindow: 1000000,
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
const DEFAULT_CONTEXT_WINDOW = 32000;

/**
 * 按 id 命中模型介绍；未命中时走启发式兜底（厂商前缀 / 视觉关键词 / 本地模型）。
 *
 * @param id 模型 id（远端返回的原始 id）
 * @param fallbackName 可选展示名（远端给的 name），命中目录时覆盖为更可读的 name
 */
export function describeModel(id: string, fallbackName?: string): ModelInfo {
  const key = (id || "").toLowerCase();
  const hit = CATALOG[key];
  if (hit) {
    return { id, ...hit };
  }

  // 启发式：厂商前缀命中
  const vendorRules: Array<{ test: RegExp; vendor: string; vision: boolean }> = [
    { test: /deepseek/, vendor: "DeepSeek", vision: false },
    { test: /qwen|qwq|tongyi/, vendor: "阿里云", vision: /vl|vision|-vl$/i.test(id) },
    { test: /gpt|o1|o3/, vendor: "OpenAI", vision: /4o|o1|o3/i.test(id) },
    { test: /claude/, vendor: "Anthropic", vision: true },
    { test: /glm/, vendor: "智谱 AI", vision: /v$|vl|vision/i.test(id) },
    { test: /gemini/, vendor: "Google", vision: true },
    { test: /kimi|moonshot/, vendor: "Moonshot", vision: false },
    { test: /ernie|yi-|abab/, vendor: "其他", vision: false },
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

  // 完全未知：给中性兜底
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

/** 把 token 数格式化为可读文案（如 1.2k / 64k / 1.0M） */
export function formatTokens(n: number): string {
  if (!n || n <= 0) return "0";
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1000) return `${(n / 1000).toFixed(n >= 10_000 ? 0 : 1)}k`;
  return `${n}`;
}
