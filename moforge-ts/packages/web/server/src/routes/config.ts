/**
 * Config。
 *
 * 导出符号：configRouter。
 */
import { Router } from "express";
import { readFileSync, writeFileSync, existsSync, mkdirSync, renameSync, chmodSync, copyFileSync, unlinkSync } from "fs";
import { join } from "path";
import { homedir } from "os";
import { logger } from "../logger.js";
import { dataPath, getSessionManager } from "@moforge/core";
import { authRequired, tokenValid } from "../auth.js";

/**
 * 配置相关的 REST 路由处理器集合。
 *
 * 提供 GET / 读取配置、PUT / 更新配置，配置持久化在用户主目录
 * ~/.moforge/config.json。
 */
export const configRouter: Router = Router();

/** #114：模型元数据存储（model_meta 表，SQLite）——上下文窗口等「第一次获取到就落库」。 */
const modelMetaMgr = getSessionManager();

/* ==================== #197 官方模型元数据（接口唯一权威） ==================== */

/**
 * 百炼官方模型接口（国内站 dashscope.aliyuncs.com，非国际站；已用本机 Key 实测 200）。
 * 该接口返回 output.models[].model_info 的 6 个上下文字段；OpenAI 兼容 /compatible-mode/v1/models
 * 只返回 id，拿不到窗口，此前的静态目录归类推断因此长期空转。
 */
const OFFICIAL_MODELS_ENDPOINT = "https://dashscope.aliyuncs.com/api/v1/models";
/** 实测 page_size=500 报 10110400（超上限），200 可用；全站 373 条约 2 页。 */
const OFFICIAL_PAGE_SIZE = 200;
/** 缓存 5 分钟，避免每次刷新设置页都打 2 次远端接口。 */
const OFFICIAL_META_TTL_MS = 5 * 60 * 1000;

/** 下发给前端的官方元数据条目（字段与 model_meta 表一一对应）。 */
export interface OfficialModelMetaPayload {
  modelId: string;
  contextWindow: number;
  maxInputTokens: number | null;
  maxOutputTokens: number | null;
  maxReasoningTokens: number | null;
  reasoningMaxInputTokens: number | null;
  reasoningMaxOutputTokens: number | null;
  name: string | null;
  provider: string | null;
  capabilities: string[];
  requestModality: string[];
  source: "official";
  updatedAt: string;
}

let officialMetaCache: { at: number; map: Map<string, OfficialModelMetaPayload> } | null = null;

/** 只用于「选哪个官方接口」，不是按厂商推断窗口值；窗口数值一律来自接口原始字段。 */
function isDashScope(baseURL: string): boolean {
  return /dashscope\.aliyuncs\.com/i.test(baseURL || "");
}

/** 数值字段清洗：只接受接口给的正数，其余写 NULL，绝不猜。 */
function numOf(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) && v > 0 ? Math.round(v) : null;
}

/**
 * 拉取官方模型元数据全量快照并逐条落库（source=official）。
 * 铁律：字段原样来自接口；接口不可用时返回空 Map，由前端统一兜底档位接管，
 * 绝不按千问 / 百炼 / 智谱 / 家族前缀补任何默认窗口值。
 */
async function loadOfficialModelMeta(apiKey: string, force = false): Promise<Map<string, OfficialModelMetaPayload>> {
  if (!force && officialMetaCache && Date.now() - officialMetaCache.at < OFFICIAL_META_TTL_MS) {
    return officialMetaCache.map;
  }
  const map = new Map<string, OfficialModelMetaPayload>();
  const key = String(apiKey || "").trim();
  if (!key) return map;
  // 仅当全量取完才写缓存：中途失败时保留已取页供本次响应，但不缓存，下次刷新重试失败页。
  let complete = true;
  for (let page = 1; page <= 5; page++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12000);
    let json: any;
    try {
      const resp = await fetch(
        `${OFFICIAL_MODELS_ENDPOINT}?page_no=${page}&page_size=${OFFICIAL_PAGE_SIZE}`,
        { headers: { Authorization: `Bearer ${key}` }, signal: controller.signal },
      );
      if (!resp.ok) { complete = false; break; }
      json = await resp.json();
    } catch {
      complete = false; // 网络/超时：保留已取到的页供本次响应，但不缓存，下次刷新重试
      break;
    } finally {
      clearTimeout(timer);
    }
    if (json?.success === false) { complete = false; break; }
    const out = json?.output;
    const rows: any[] = Array.isArray(out?.models) ? out.models : [];
    if (!rows.length) break;
    for (const m of rows) {
      const info = m?.model_info;
      const cw = numOf(info?.context_window);
      const id = String(m?.model || "").trim();
      if (!id || !cw) continue;
      const rec: OfficialModelMetaPayload = {
        modelId: id,
        contextWindow: cw,
        maxInputTokens: numOf(info.max_input_tokens),
        maxOutputTokens: numOf(info.max_output_tokens),
        maxReasoningTokens: numOf(info.max_reasoning_tokens),
        reasoningMaxInputTokens: numOf(info.reasoning_max_input_tokens),
        reasoningMaxOutputTokens: numOf(info.reasoning_max_output_tokens),
        name: m.name ?? null,
        provider: m.provider ?? null,
        capabilities: Array.isArray(m.capabilities) ? m.capabilities : [],
        requestModality: Array.isArray(m.inference_metadata?.request_modality)
          ? m.inference_metadata.request_modality : [],
        source: "official",
        updatedAt: new Date().toISOString(),
      };
      map.set(id.toLowerCase(), rec);
      // #197：获取到之后立即记录到 model_meta 表（用户明确要求）。
      modelMetaMgr.upsertOfficialModelMeta({
        modelId: id,
        contextWindow: cw,
        maxInputTokens: rec.maxInputTokens,
        maxOutputTokens: rec.maxOutputTokens,
        maxReasoningTokens: rec.maxReasoningTokens,
        reasoningMaxInputTokens: rec.reasoningMaxInputTokens,
        reasoningMaxOutputTokens: rec.reasoningMaxOutputTokens,
        name: rec.name,
        provider: rec.provider,
        metaJson: JSON.stringify({
          capabilities: rec.capabilities,
          requestModality: rec.requestModality,
          inferenceProvider: m.inference_provider ?? null,
        }),
      });
    }
    const total = Number(out?.total) || 0;
    if (page * OFFICIAL_PAGE_SIZE >= total) break;
    if (page === 5) complete = false; // 分页触顶仍未取完，视为半量
  }
  if (complete && map.size > 0) officialMetaCache = { at: Date.now(), map };
  logger.info("config", `官方模型元数据拉取完成：${map.size} 条`);
  return map;
}

/** 配置目录：~/.moforge */
const CONFIG_DIR = dataPath();
/** 配置文件完整路径 */
const CONFIG_PATH = join(CONFIG_DIR, "config.json");

/** 内置默认配置：包含若干预置 Provider、默认最大轮次/工具超时/字体/主题。 */
const defaultConfig = {
  /** #197：接口取不到窗口时的统一兜底档位（token），做成设置项；默认 128k。
   * 可选档位见前端 modelCatalog.CONTEXT_WINDOW_FALLBACK_TIERS（128k / 512k / 1M）。
   * 注意：这是「全局统一兜底」，不是按厂商/家族推断出来的模型默认值。 */
  contextWindowFallback: 131072,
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
 * 读取 config.json 原文（兼容 Windows 记事本另存带来的 UTF-8 BOM）。
 * BOM 残留会让 JSON.parse 直接抛 Unexpected token，历史上属「配置突然读不出来」的隐形原因。
 */
function readConfigText(): string {
  return readFileSync(CONFIG_PATH, "utf-8").replace(/^\uFEFF/, "");
}

/**
 * #226 损坏现场保留（墨桥 D-06）：把解析失败的 config.json 改名成
 * config.corrupt-<时间戳>.json，**绝不删除**；返回保留路径（失败返回 null）。
 * 不保留的后果是：下一次 PUT 会把损坏文件整体覆盖，用户原来的 provider/Key 再也找不回。
 */
function preserveCorruptConfig(): string | null {
  const ts = new Date().toISOString().replace(/[-:]/g, "").replace("T", "").slice(0, 14);
  const target = join(CONFIG_DIR, `config.corrupt-${ts}.json`);
  try {
    renameSync(CONFIG_PATH, target);
    return target;
  } catch {
    return null;
  }
}

/** 读取写前备份 config.json.bak（存在且可解析才返回）。 */
function readBackupConfig(): any | null {
  const bakPath = `${CONFIG_PATH}.bak`;
  if (!existsSync(bakPath)) return null;
  try {
    return JSON.parse(readFileSync(bakPath, "utf-8").replace(/^\uFEFF/, ""));
  } catch {
    return null;
  }
}

/**
 * 加载并合并配置：从 CONFIG_PATH 读取存储配置与默认配置合并，activeProvider 悬空时回退首个 Provider（#51）。
 * @returns 合并后的完整配置对象
 */
export function loadConfig(): typeof defaultConfig {
  let stored: any = {};
  if (existsSync(CONFIG_PATH)) {
    try {
      stored = JSON.parse(readConfigText());
    } catch (err) {
      // #226（墨桥 D-06）：解析失败**不能**静默当默认值 —— 上层拿默认值再 saveConfig 会把
      // 用户配置整体覆盖成默认。先把现场保留，再尝试用写前备份恢复。
      const keptAs = preserveCorruptConfig();
      const recovered = readBackupConfig();
      if (recovered) {
        stored = recovered;
        logger.warn(
          "config",
          `config.json 解析失败（${(err as Error)?.message}），已从 config.json.bak 恢复；损坏副本：${keptAs ?? "保留失败"}`,
        );
      } else {
        logger.error(
          "config",
          `config.json 解析失败（${(err as Error)?.message}）且无可用备份，本次回退默认配置；损坏副本：${keptAs ?? "保留失败"}`,
        );
      }
    }
  }
  const merged: typeof defaultConfig = { ...defaultConfig, ...stored };
  merged.providers = mergeProviders(defaultConfig.providers, stored.providers);
  // #289 修正：旧版曾把受信任目录做成全局 config.trustedDirs，已改为工作空间级 DB 存储，清理残留字段。
  delete (merged as any).trustedDirs;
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
 * 1. 配置目录 `~/.moforge` 创建时权限 0o700（仅属主可读写）；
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

  const json = JSON.stringify(config, null, 2);

  // #226（墨桥 D-06）：内容完全相同就不写盘、也不轮转备份 —— 否则每次 PUT 都会把
  // config.json.bak 冲成当前内容，真出问题时反而没有「上一版」可用。
  try {
    if (existsSync(CONFIG_PATH) && readFileSync(CONFIG_PATH, "utf-8") === json) return;
  } catch { /* 读不到就照常写 */ }

  // 写前备份：旧文件 → config.json.bak（备份失败只告警，不阻断本次保存）
  try {
    if (existsSync(CONFIG_PATH)) copyFileSync(CONFIG_PATH, `${CONFIG_PATH}.bak`);
  } catch (err) {
    logger.warn("config", `备份 config.json 失败（继续写入）`, (err as Error)?.message);
  }

  const tmpPath = `${CONFIG_PATH}.${process.pid}.tmp`;
  writeFileSync(tmpPath, json, { mode: 0o600 });
  try {
    try {
      chmodSync(tmpPath, 0o600);
    } catch { /* Windows 上 chmod 语义有限，忽略 */ }
    renameSync(tmpPath, CONFIG_PATH);
  } catch (err) {
    // Windows 下 rename 可能被杀软/索引器短暂占用（EPERM/EBUSY）。同步 API 没有 sleep，
    // 与其自旋阻塞事件循环，不如降级为直接覆写：保住本次保存比坚持原子性更重要。
    logger.warn("config", "原子替换失败，降级为直接覆写", (err as Error)?.message);
    try {
      writeFileSync(CONFIG_PATH, json, { mode: 0o600 });
    } finally {
      try {
        unlinkSync(tmpPath);
      } catch { /* 临时文件清不掉不影响主文件 */ }
    }
  }

  try {
    chmodSync(CONFIG_PATH, 0o600);
  } catch { /* 同上 */ }

  // 二次读比对：把「写了但没生效」从静默失败变成显式错误
  let written: string;
  try {
    written = readFileSync(CONFIG_PATH, "utf-8");
  } catch (err) {
    logger.error("config", "配置写入后回读失败", (err as Error)?.message);
    throw err;
  }
  if (written !== json) {
    logger.error("config", "配置写入校验失败：落盘内容与预期不一致", `expect=${json.length}B actual=${written.length}B`);
    throw new Error("配置写入校验失败：落盘内容与预期不一致（请检查磁盘权限或文件占用）");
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

// #197：Upsert 单条模型元数据。official=官方接口全字段快照；catalog/runtime/override 为历史基础写入。
configRouter.put("/model-meta", (req, res) => {
  const body = (req.body || {}) as any;
  const modelId = String(body.modelId || "").trim();
  const cw = Number(body.contextWindow);
  if (!modelId || !(cw > 0)) {
    return res.status(400).json({ error: "modelId 与正数 contextWindow 必填" });
  }
  const wantsOfficial = body.source === "official"
    || ["maxInputTokens", "maxOutputTokens", "maxReasoningTokens",
        "reasoningMaxInputTokens", "reasoningMaxOutputTokens"].some((k) => body[k] !== undefined);
  try {
    if (wantsOfficial) {
      modelMetaMgr.upsertOfficialModelMeta({
        modelId,
        contextWindow: cw,
        maxInputTokens: numOf(body.maxInputTokens),
        maxOutputTokens: numOf(body.maxOutputTokens),
        maxReasoningTokens: numOf(body.maxReasoningTokens),
        reasoningMaxInputTokens: numOf(body.reasoningMaxInputTokens),
        reasoningMaxOutputTokens: numOf(body.reasoningMaxOutputTokens),
        name: body.name ?? null,
        provider: body.provider ?? null,
        metaJson: body.metaJson ?? null,
      });
    } else {
      const src = body.source === "override" || body.source === "runtime" ? body.source : "catalog";
      modelMetaMgr.upsertModelMeta(modelId, cw, src);
    }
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
  delete (merged as any).trustedDirs;
  // D-14（墨桥手册，2026-11-28 家族审查实锤）：墨桥等外部工具按家族约定写入
  // mobridge* 前缀的 provider（家族命名空间）。前端内存快照若早于外部写入——
  // 「普通保存」的请求体里就没有它们，整体回写会把外部条目抹掉（用户实锤：
  // 墨桥写入后回墨坊点保存，条目消失/activeProvider 回退）。按 id 前缀从磁盘回补；
  // 用户自己的 provider 不带此前缀，正常删除不受影响。
  const bodyProviderIds = new Set(
    (Array.isArray(merged.providers) ? merged.providers : []).map((p: any) => p?.id),
  );
  const diskProviders = Array.isArray(disk.providers) ? disk.providers : [];
  for (const external of diskProviders) {
    if (
      external &&
      typeof external.id === "string" &&
      external.id.startsWith("mobridge") &&
      !bodyProviderIds.has(external.id)
    ) {
      merged.providers.push(external);
    }
  }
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
 * PUT /embedding —— 语义检索配置专用写入接口（配置隔离，2026-12-12）。
 * 只改 config.embedding 一个键，绝不动 providers / activeProvider 等对话区配置——
 * 从接口层保证「改语义检索绝不触碰对话模型」，根治全量 PUT 的内存态覆盖隐患。
 * apiKey 掩码保护同主 PUT：掩码/空不覆盖磁盘真实密钥。
 */
configRouter.put("/embedding", (req, res) => {
  const disk = loadConfig();
  const body = (req.body || {}) as any;
  const cur = (disk.embedding || {}) as any;
  const next: any = { ...cur, ...body };
  // 掩码/空 Key 不覆盖磁盘真实密钥（与主 PUT 同口径）
  if (isMaskedKey(next.apiKey)) {
    next.apiKey = isMaskedKey(cur.apiKey) ? "" : cur.apiKey;
  }
  if (next.apiKey === undefined) delete next.apiKey;
  const merged = { ...disk, embedding: next };
  saveConfig(merged);
  res.json({ ok: true, embedding: maskConfigSecrets(merged).embedding });
});

/**
 * #1213：POST /embedding-models — 拉取语义检索 Embedding 可用模型列表。
 *
 * 与 GET /models 的区别：
 *  - 用 embedding 自己的 baseURL/apiKey（可能与任何对话厂商都不同），不读 provider；
 *  - 草稿凭据从 request body 传（用户刚填未保存的值），优先于磁盘——避免读到旧 key 拉取失败；
 *  - 用 POST + body 而非 GET query，避免明文 key 进入 URL / 浏览器历史 / 访问日志；
 *  - 失败诚实返回空列表 + error，不返回假数据；响应绝不回显 apiKey。
 */
configRouter.post("/embedding-models", async (req, res) => {
  const body = (req.body || {}) as any;
  const disk = (loadConfig() as any).embedding || {};
  const baseURLRaw = String(body.baseURL ?? disk.baseURL ?? "").trim();
  const apiKeyRaw = String(body.apiKey ?? "").trim();
  // 前端 draft 的 key 常是掩码（keyConfigured=true 时不回显明文）或空——两者都回退磁盘真实 key；
  // 只有 body 传了明文新值（用户刚填未保存）才覆盖，实现「填完即拉」。
  const apiKey = isMaskedKey(apiKeyRaw) ? String(disk.apiKey || "") : apiKeyRaw;
  const provider = String(body.provider ?? disk.provider ?? "openai");
  const isOllama = provider === "ollama" || /11434/.test(baseURLRaw);

  if (!baseURLRaw) {
    return res.json({ models: [], error: "请先填写 BaseURL" });
  }
  if (!isOllama && !apiKey) {
    return res.json({ models: [], error: "请先填写 API Key" });
  }

  try {
    const base = baseURLRaw.replace(/\/$/, "");
    if (isOllama) {
      const tagRes = await fetch(base.replace(/\/v1$/, "") + "/api/tags");
      if (!tagRes.ok) return res.json({ models: [], error: `Ollama 返回 HTTP ${tagRes.status}` });
      const data = await tagRes.json() as any;
      const models = (data.models || []).map((m: any) => String(m.name || "").trim()).filter(Boolean);
      return res.json({ models });
    }
    const headers: Record<string, string> = {};
    if (apiKey && apiKey !== "ollama") headers.Authorization = `Bearer ${apiKey}`;
    const r = await fetch(base.replace(/\/v1$/, "") + "/v1/models", { headers });
    if (!r.ok) return res.json({ models: [], error: `模型接口返回 HTTP ${r.status}` });
    const data = await r.json() as any;
    const models = (data.data || [])
      .map((m: any) => String(m?.id ?? "").trim())
      .filter(Boolean);
    return res.json({ models });
  } catch (e) {
    return res.json({ models: [], error: (e as Error)?.message || String(e) });
  }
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
    // OpenAI 兼容 /v1/models（只返回 id，不含窗口；窗口一律由官方接口提供）
    const headers: Record<string, string> = {};
    if (provider.apiKey && provider.apiKey !== "ollama") {
      headers["Authorization"] = `Bearer ${provider.apiKey}`;
    }
    const force = req.query.refresh === "1" || req.query.refresh === "true";
    const modelRes = await fetch(`${baseURL}/models`, { headers });
    if (modelRes.ok) {
      const data = await modelRes.json() as any;
      // #197：官方接口元数据（唯一权威）。失败时 officialMap 为空 → 前端统一兜底，绝不归类推断。
      let officialMap = new Map<string, OfficialModelMetaPayload>();
      if (isDashScope(baseURL) && provider.apiKey && !isMaskedKey(provider.apiKey)) {
        try {
          officialMap = await loadOfficialModelMeta(String(provider.apiKey).trim(), force);
        } catch { /* 官方接口失败不阻断模型列表 */ }
      }
      const remoteModels = (data.data || []).map((m: any) => {
        // #197：模型 id 可能带尾随空白（本机 qwen 配置实测为 "qwen3.8-flash\t"），先 trim 再精确匹配。
        const id = String(m?.id ?? "").trim();
        return {
          id,
          name: id,
          // 启发式判断 vision 能力（与窗口无关，不参与上下文口径）
          isVision: /vl|vision|4v|gpt-4o|glm-4v|gemini|claude|qwen-?vl|deepseek-?vl|internvl|pixtral|llava|minicpm-?v/i.test(id),
          // 只接受接口返回的窗口字段：官方接口优先，其次兼容 /v1/models 的 context_length。
          contextLength: numOf(m?.context_length) ?? numOf(m?.context_window) ?? numOf(m?.contextLength) ?? undefined,
        };
      });
      // 兼容 /v1/models 若真回了 context_length，也落库为 runtime（同为接口数据，非推断）。
      for (const m of remoteModels) {
        if (m.contextLength && m.contextLength > 0) {
          modelMetaMgr.upsertModelMeta(m.id, m.contextLength, "runtime");
        }
      }
      // 合并远端与内置，去重
      const builtin = builtinDefaults[providerId] || [];
      const seen = new Set(remoteModels.map((m: any) => m.id.toLowerCase()));
      // 当前激活模型即使不在列表里，只要有官方元数据也补一条，保证用户手上的模型一定有真实窗口。
      const activeId = String(provider.model || "").trim();
      if (activeId && !seen.has(activeId.toLowerCase()) && officialMap.has(activeId.toLowerCase())) {
        remoteModels.push({ id: activeId, name: activeId, isVision: false, contextLength: undefined });
      }
      const merged = [...remoteModels, ...builtin.filter((b) => !seen.has(b.id.toLowerCase()))].map((m: any) => {
        const om = officialMap.get(String(m.id).trim().toLowerCase());
        return om
          ? { ...m, contextLength: om.contextWindow, officialMeta: om, metaSource: "official" as const }
          : { ...m, metaSource: m.contextLength ? ("runtime" as const) : ("none" as const) };
      });
      return res.json({
        models: merged,
        meta: {
          officialAvailable: officialMap.size > 0,
          officialCount: officialMap.size,
          fetchedAt: officialMap.size > 0 ? new Date().toISOString() : null,
        },
      });
    }
    // 远端拉取失败 → 返回内置，且不携带任何窗口值（由前端统一兜底档位接管）
    return res.json({
      models: builtinDefaults[providerId] || [{ id: String(provider.model || "").trim(), name: String(provider.model || "").trim() }],
      meta: { officialAvailable: false, officialCount: 0, fetchedAt: null },
    });
  } catch {
    return res.json({
      models: builtinDefaults[providerId] || [{ id: String(provider.model || "").trim(), name: String(provider.model || "").trim() }],
      meta: { officialAvailable: false, officialCount: 0, fetchedAt: null },
    });
  }
});
