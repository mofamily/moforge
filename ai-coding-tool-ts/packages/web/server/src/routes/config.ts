import { Router } from "express";
import { readFileSync, writeFileSync, existsSync, mkdirSync, renameSync, chmodSync } from "fs";
import { join } from "path";
import { homedir } from "os";
import { logger } from "../logger.js";

/**
 * 配置相关的 REST 路由处理器集合。
 *
 * 提供 GET / 读取配置、PUT / 更新配置，配置持久化在用户主目录
 * ~/.ai-coding-tool/config.json。
 */
export const configRouter: Router = Router();

/** 配置目录：~/.ai-coding-tool */
const CONFIG_DIR = join(homedir(), ".ai-coding-tool");
/** 配置文件完整路径 */
const CONFIG_PATH = join(CONFIG_DIR, "config.json");

/** 内置默认配置：包含若干预置 Provider、默认最大轮次/工具超时/字体/主题。 */
const defaultConfig = {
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
  ],
  activeProvider: "deepseek",
  maxTurns: 30,
  toolTimeout: 120,
  fontSize: 14,
  theme: "dark" as const,
};

/**
 * 读取配置：优先读取磁盘上的 config.json 并与默认配置浅合并。
 *
 * 失败安全：文件不存在或解析失败时回退到 defaultConfig，不影响主流程。
 *
 * @returns 合并后的配置对象
 */
function loadConfig(): typeof defaultConfig {
  try {
    if (existsSync(CONFIG_PATH)) {
      const raw = readFileSync(CONFIG_PATH, "utf-8");
      return { ...defaultConfig, ...JSON.parse(raw) };
    }
  } catch { /* use default */ }
  return { ...defaultConfig };
}

/**
 * 持久化配置到 config.json（UTF-8，2 空格缩进）。
 *
 * F5 凭证加固：配置含各 Provider 的 apiKey（敏感）。落盘策略：
 * 1. 配置目录 `~/.ai-coding-tool` 创建时权限 0o700（仅属主可读写）；
 * 2. 先写入临时文件并设 0o600，再原子 rename 替换，避免半写/并发读到损坏内容；
 * 3. 最终文件 chmod 0o600，确保**仅当前用户**可读，杜绝同机其它用户读取明文凭证。
 *
 * 说明：本应用为「本地优先」代理，apiKey 必须落盘才能调用远端模型（且 /api/config/models
 * 需用它鉴权），因此无法完全不落盘；0o600 已是该约束下的最小暴露面。多用户/跨机场景请
 * 配合 AUTH_TOKEN 鉴权（见 auth.ts）与 HOST=127.0.0.1 绑定。
 *
 * @param config 要保存的配置对象
 */
function saveConfig(config: typeof defaultConfig) {
  if (!existsSync(CONFIG_DIR)) {
    mkdirSync(CONFIG_DIR, { recursive: true, mode: 0o700 });
  }
  // 目录权限尽力收敛（已存在时 chmod 不报错即可）
  try {
    chmodSync(CONFIG_DIR, 0o700);
  } catch { /* 权限已满足或非属主，忽略 */ }

  const tmpPath = `${CONFIG_PATH}.tmp`;
  writeFileSync(tmpPath, JSON.stringify(config, null, 2), { mode: 0o600 });
  try {
    chmodSync(tmpPath, 0o600);
    renameSync(tmpPath, CONFIG_PATH);
    chmodSync(CONFIG_PATH, 0o600);
  } catch (err) {
    logger.error("config", "保存配置文件失败", (err as Error)?.message);
    throw err;
  }
  logger.info("config", "配置已持久化（权限 0600）");
}

/** GET / — 返回当前配置（加载并合并默认值）。 */
configRouter.get("/", (_req, res) => {
  res.json(loadConfig());
});

/** PUT / — 合并请求体到现有配置并持久化，回显合并结果。 */
configRouter.put("/", (req, res) => {
  const merged = { ...loadConfig(), ...req.body };
  saveConfig(merged);
  res.json(merged);
});

/**
 * GET /models?providerId= — 拉取指定 Provider 的可用模型列表（问题8/§4.8）。
 * 调用 OpenAI 兼容的 /v1/models 端点，Ollama 用 /api/tags。
 * 失败时返回内置默认模型列表（不阻断用户）。
 */
configRouter.get("/models", async (req, res) => {
  const providerId = req.query.providerId as string;
  const config = loadConfig();
  const provider = config.providers.find((p) => p.id === providerId);
  if (!provider) return res.status(404).json({ error: "provider not found" });

  // 内置默认模型（按 provider 给不同列表）
  const builtinDefaults: Record<string, { id: string; name: string }[]> = {
    deepseek: [
      { id: "deepseek-chat", name: "DeepSeek Chat" },
      { id: "deepseek-reasoner", name: "DeepSeek Reasoner (R1)" },
    ],
    qwen: [
      { id: "qwen-plus", name: "通义千问 Plus" },
      { id: "qwen-turbo", name: "通义千问 Turbo" },
      { id: "qwen-max", name: "通义千问 Max" },
    ],
  };

  try {
    const baseURL = provider.baseURL.replace(/\/$/, "");
    // Ollama 用 /api/tags
    if (provider.id.includes("ollama") || baseURL.includes("11434")) {
      const tagRes = await fetch(`${baseURL.replace("/v1", "")}/api/tags`);
      if (tagRes.ok) {
        const data = await tagRes.json() as any;
        const models = (data.models || []).map((m: any) => ({
          id: m.name,
          name: m.name,
          isVision: false,
        }));
        return res.json({ models });
      }
    }
    // OpenAI 兼容 /v1/models
    const headers: Record<string, string> = {};
    if (provider.apiKey && provider.apiKey !== "ollama") {
      headers["Authorization"] = `Bearer ${provider.apiKey}`;
    }
    const modelRes = await fetch(`${baseURL}/models`, { headers });
    if (modelRes.ok) {
      const data = await modelRes.json() as any;
      const remoteModels = (data.data || []).map((m: any) => ({
        id: m.id,
        name: m.id,
        // 启发式判断 vision 能力
        isVision: /vl|vision|4v|gpt-4o|glm-4v|gemini|claude|qwen-?vl|deepseek-?vl|internvl|pixtral|llava|minicpm-?v/i.test(m.id),
      }));
      // 合并远端与内置，去重
      const builtin = builtinDefaults[providerId] || [];
      const seen = new Set(remoteModels.map((m: any) => m.id));
      const merged = [...remoteModels, ...builtin.filter((b) => !seen.has(b.id))];
      return res.json({ models: merged });
    }
    // 远端拉取失败 → 返回内置
    return res.json({ models: builtinDefaults[providerId] || [{ id: provider.model, name: provider.model }] });
  } catch {
    return res.json({ models: builtinDefaults[providerId] || [{ id: provider.model, name: provider.model }] });
  }
});
