/**
 * Config。
 *
 * 导出符号：configRouter。
 */
import { Router } from "express";
import { readFileSync, writeFileSync, existsSync, mkdirSync, renameSync, chmodSync } from "fs";
import { join } from "path";
import { homedir } from "os";
import { logger } from "../logger.js";
import { dataPath, getSessionManager } from "@ai-tool/core";
import { authRequired, tokenValid } from "../auth.js";

/**
 * 配置相关的 REST 路由处理器集合。
 *
 * 提供 GET / 读取配置、PUT / 更新配置，配置持久化在用户主目录
 * ~/.mofang/config.json。
 */
export const configRouter: Router = Router();

/** #114：模型元数据存储（model_meta 表，SQLite）——上下文窗口等「第一次获取到就落库」。 */
const modelMetaMgr = getSessionManager();

/** 配置目录：~/.mofang */
const CONFIG_DIR = dataPath();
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
    {
      id: "zhipu",
      name: "智谱 GLM",
      baseURL: "https://open.bigmodel.cn/api/paas/v4",
      apiKey: "",
      model: "glm-4-flash",
      description: "国产大模型，免费额度",
    },
  ],
  activeProvider: "deepseek",
  // #187：默认不限制轮次（0）。GET /api/config 会覆盖前端默认值，这里必须同口径，
  // 否则新装用户「设置页显示 0、实际被接口改回 30」。
  maxTurns: 0,
  toolTimeout: 120,
  // #163：HITL 中断等待策略（此前 core 内 10 分钟硬编码、无配置入口）。
  // interruptTimeoutMs 单位毫秒，0 = 永不超时；interruptTimeoutAction: decline | pause_only | wait
  interruptTimeoutMs: 600000,
  interruptTimeoutAction: "decline" as "decline" | "pause_only" | "wait",
  fontSize: 14,
  theme: "dark" as const,
  embedding: {
    // #117：召回默认打开（用户要求）。未单独配置 embedding 时自动回退到对话 Provider 的凭据，
    // 并按 Provider 选择匹配的 embedding 模型（见 agent-service FALLBACK_EMBED_MODEL）。
    enabled: true,
    provider: "openai",
    model: "text-embedding-3-small",
    baseURL: "https://api.openai.com",
    apiKey: "",
    dimension: 1536,
  },
};

/**
 * 读取配置：优先读取磁盘上的 config.json 并与默认配置浅合并。
 *
 * 失败安全：文件不存在或解析失败时回退到 defaultConfig，不影响主流程。
 *
 * @returns 合并后的配置对象
 */
function mergeProviders(seed: any[], stored: any[], base?: any[]): any[] {
  const list = Array.isArray(stored) ? stored : [];
  const out: any[] = [];
  const seen = new Set<string>();
  const baseList = Array.isArray(base) ? base : [];
  const baseOf = (id?: string) => baseList.find((p: any) => p && p.id === id) || {};
  // #51：unknown-* 兜底 id 先按 name 归位到内置 Provider（apiKey 原样保留）。
  // 前端 normalizeProviders 给旧数据生成的 `unknown-<ts>-<i>` 兜底 id 一旦被 PUT 持久化，
  // 按 id 匹配不到任何内置厂商，fetchModels 必 404 —— 在合并入口统一归位。
  const byName = new Map<string, any>(seed.map((s) => [s.name, s]));
  const normalized = list.map((p: any) => {
    if (p && typeof p === "object" && typeof p.id === "string" && p.id.startsWith("unknown-")) {
      const b = byName.get(p.name);
      if (b) return { ...p, id: b.id };
    }
    return p;
  });
  for (const s of seed) {
    const st = normalized.find((p: any) => p && p.id === s.id) || {};
    const baseP = baseOf(s.id);
    out.push({
      ...s,
      ...st,
      name: st.name && String(st.name).trim() ? String(st.name) : s.name,
      description:
        st.description && String(st.description).trim() ? String(st.description) : s.description,
      baseURL: st.baseURL && String(st.baseURL).trim() ? String(st.baseURL) : s.baseURL,
      model: st.model && String(st.model).trim() ? String(st.model) : s.model,
      // #99：掩码/空 key 不覆盖磁盘真实密钥。优先用请求体传入的真实 key（用户刚输入），
      // 否则回退磁盘中已持久化的真实 key，最后才用 seed 默认空值。
      apiKey: isMaskedKey(st.apiKey) ? (baseP.apiKey || s.apiKey) : st.apiKey,
    });
    seen.add(s.id);
  }
  for (const p of normalized) {
    if (p && p.id && !seen.has(p.id)) {
      // #99：未知 provider 同样保护：掩码/空 key 时回退磁盘真实密钥。
      if (isMaskedKey(p.apiKey)) {
        const baseP = baseOf(p.id);
        p.apiKey = baseP.apiKey || "";
      }
      out.push(p);
    }
  }
  return out;
}

/**
 * 加载并合并配置：从 CONFIG_PATH 读取存储配置与默认配置合并，activeProvider 悬空时回退首个 Provider（#51）。
 * @returns 合并后的完整配置对象
 */
export function loadConfig(): typeof defaultConfig {
  let stored: any = {};
  try {
    if (existsSync(CONFIG_PATH)) {
      stored = JSON.parse(readFileSync(CONFIG_PATH, "utf-8"));
    }
  } catch { /* use default */ }
  const merged: typeof defaultConfig = { ...defaultConfig, ...stored };
  merged.providers = mergeProviders(defaultConfig.providers, stored.providers);
  // #51：activeProvider 悬空（指向不存在或已被归位替换的 id）时回退第一个 Provider，
  // 避免前端 fetchModels(activeProvider) 直接 404
  if (!merged.providers.some((p: any) => p && p.id === merged.activeProvider)) {
    merged.activeProvider = merged.providers[0]?.id ?? "deepseek";
  }
  return merged;
}

/**
 * P1-7：密钥脱敏。list 响应中绝不返回 apiKey 明文，仅保留末 4 位用于提示「是否已配置」。
 * 空值或长度 ≤4 统一返回 `***`，否则 `****abcd`。
 */
function maskApiKey(key?: string): string {
  if (!key || key.length <= 4) return "***";
  return "****" + key.slice(-4);
}

/**
 * #99：判断一个 apiKey 是否为脱敏掩码或空值（不可作为真实密钥使用）。
 * 脱敏格式：`***`（长度 ≤4）或 `****abcd`（保留末 4 位）；ollama 用占位 `ollama`。
 */
function isMaskedKey(k?: string): boolean {
  if (!k) return true;
  if (k === "ollama") return true;
  if (k === "***") return true;
  if (k.startsWith("****")) return true;
  return false;
}

/** 返回配置副本，其中所有 apiKey（provider 与 embedding）均为脱敏后的掩码，并附带是否已配置真实密钥的标记。 */
function maskConfigSecrets(cfg: any): any {
  const out: any = { ...cfg };
  if (Array.isArray(out.providers)) {
    out.providers = out.providers.map((p: any) => ({
      ...p,
      // #99：是否已配置真实密钥（非掩码/空）。前端据此诚实显示「已配置/待配置」。
      keyConfigured: !isMaskedKey(p?.apiKey),
      apiKey: maskApiKey(p?.apiKey),
    }));
  }
  if (out.embedding && typeof out.embedding === "object") {
    const embOut: any = {
      ...out.embedding,
      keyConfigured: !isMaskedKey(out.embedding.apiKey),
      apiKey: maskApiKey(out.embedding.apiKey),
    };
    // #121-a：autoFrom 是服务端自动配置的来源快照（内含明文 Key），绝不下发前端；
    // 快照仅服务端留存，PUT 侧从磁盘配置回补（前端无需也无法回传）。
    delete embOut.autoFrom;
    out.embedding = embOut;
  }
  // #161：anysearch API Key 脱敏（与 embedding 同口径），GET 列表绝不返回明文
  if (out.anysearch && typeof out.anysearch === "object") {
    out.anysearch = {
      ...out.anysearch,
      keyConfigured: !isMaskedKey(out.anysearch.apiKey),
      apiKey: maskApiKey(out.anysearch.apiKey),
    };
  }
  return out;
}
/**
 * 持久化配置到 config.json（UTF-8，2 空格缩进）。
 *
 * F5 凭证加固：配置含各 Provider 的 apiKey（敏感）。落盘策略：
 * 1. 配置目录 `~/.mofang` 创建时权限 0o700（仅属主可读写）；
 * 2. 先写入临时文件并设 0o600，再原子 rename 替换，避免半写/并发读到损坏内容；
 * 3. 最终文件 chmod 0o600，确保**仅当前用户**可读，杜绝同机其它用户读取明文凭证。
 *
 * 说明：本应用为「本地优先」代理，apiKey 必须落盘才能调用远端模型（且 /api/config/models
 * 需用它鉴权），因此无法完全不落盘；0o600 已是该约束下的最小暴露面。多用户/跨机场景请
 * 配合 AUTH_TOKEN 鉴权（见 auth.ts）与 HOST=127.0.0.1 绑定。
 *
 * @param config 要保存的配置对象
 */
export function saveConfig(config: typeof defaultConfig) {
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

/** GET / — 返回当前配置（加载并合并默认值），apiKey 一律脱敏（P1-7）。 */
// #114：全量列出模型元数据（前端启动回灌 runtime 窗口层用）
configRouter.get("/model-meta", (_req, res) => {
  try {
    res.json(modelMetaMgr.listModelMeta());
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

// #114：Upsert 单条模型元数据（source: catalog=目录命中 / runtime=厂商接口返回 / override=用户手填）
configRouter.put("/model-meta", (req, res) => {
  const { modelId, contextWindow, source } = (req.body || {}) as {
    modelId?: string;
    contextWindow?: number;
    source?: string;
  };
  if (!modelId || !(Number(contextWindow) > 0)) {
    return res.status(400).json({ error: "modelId 与正数 contextWindow 必填" });
  }
  const src = source === "override" || source === "runtime" ? source : "catalog";
  try {
    modelMetaMgr.upsertModelMeta(modelId, Number(contextWindow), src);
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

configRouter.get("/", (_req, res) => {
  res.json(maskConfigSecrets(loadConfig()));
});

/**
 * GET /secrets — 仅在 AUTH_TOKEN 已配置且本次请求携带合法令牌时，返回含明文 apiKey 的完整配置；
 * 否则 401（绝不泄露明文）。按需查看明文时使用，默认 list 接口始终脱敏。
 */
configRouter.get("/secrets", (req, res) => {
  if (!authRequired || !tokenValid(req)) {
    return res.status(401).json({ error: "未授权：查看明文密钥需配置并携带有效的 AUTH_TOKEN" });
  }
  // 注意：此处返回真实密钥，但绝不向日志输出。
  res.json(loadConfig());
});

/** PUT / — 合并请求体到现有配置并持久化，回显合并结果。 */
configRouter.put("/", (req, res) => {
  const disk = loadConfig();
  const merged = { ...disk, ...req.body };
  // #51/#99：落盘前重跑内置合并（含 unknown-* 归位）；base=磁盘真实密钥作为掩码回退基线，
  // 即使前端把脱敏掩码原样回传，也不会覆盖磁盘上已持久化的真实 key。
  merged.providers = mergeProviders(defaultConfig.providers, merged.providers, disk.providers);
  // #99：embedding apiKey 同样保护——掩码/空时不覆盖磁盘真实密钥。
  if (merged.embedding && disk.embedding) {
    if (isMaskedKey(merged.embedding.apiKey)) {
      // #121-e：disk 值本身若也是掩码（历史写盘事故残留的 "***"/"****xxxx"），置空而非回补——
      // 否则掩码垃圾会被「保护逻辑」永久固化成假 Key（阻断 #119 自动配置 + dedicatedUsable 误判可用）。
      merged.embedding.apiKey = isMaskedKey(disk.embedding.apiKey) ? "" : disk.embedding.apiKey;
    }
    // #121-b：autoFrom 快照 GET 已剥离、前端无法回传——从磁盘回补，防止前端保存动作
    // 把 #119/#120 自动同步的来源快照抹掉（抹掉后厂商切换/Key 轮换将不再自动同步）。
    // （autoFrom 为运行期动态字段，defaultConfig 静态类型不含它，故 as any 访问。）
    const mEmb = merged.embedding as any;
    const dEmb = disk.embedding as any;
    if (mEmb.autoFrom === undefined && dEmb && dEmb.autoFrom !== undefined) {
      mEmb.autoFrom = dEmb.autoFrom;
    }
  }
  // #161：anysearch.apiKey 掩码保护——与 embedding 同口径，掩码/空不覆盖磁盘真实密钥
  if (merged.anysearch) {
    const dAny = (disk as any).anysearch;
    if (isMaskedKey(merged.anysearch.apiKey)) {
      merged.anysearch.apiKey = dAny && !isMaskedKey(dAny.apiKey) ? dAny.apiKey : "";
    }
  }
  saveConfig(merged);
  // 回显脱敏结果（绝不返回明文密钥）
  res.json(maskConfigSecrets(merged));
});

/**
 * GET /models?providerId= — 拉取指定 Provider 的可用模型列表（问题8/§4.8）。
 * 调用 OpenAI 兼容的 /v1/models 端点，Ollama 用 /api/tags。
 * 失败时返回内置默认模型列表（不阻断用户）。
 */
configRouter.get("/models", async (req, res) => {
  const providerId = req.query.providerId as string;
  const config = loadConfig();
  // #51：本端配置未命中时回退内置默认 Provider；404 信息带上 providerId 便于定位
  const provider = config.providers.find((p) => p.id === providerId)
    ?? defaultConfig.providers.find((p) => p.id === providerId);
  if (!provider) return res.status(404).json({ error: `provider not found: ${providerId}` });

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
        // Q2：透传 provider 返回的真实上下文窗口（不同厂商字段名不一，尽量兼容）
        contextLength: m.context_length ?? m.context_window ?? m.contextLength ?? undefined,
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
