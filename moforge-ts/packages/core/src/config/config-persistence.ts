/**
 * Config persistence。
 *
 * 导出符号：ConfigPersistence, configStore。
 */
import { promises as fs } from "fs";
import path from "path";
import os from "os";
import { encryptApiKey, decryptApiKey } from "../security/security-manager";
import { dataPath } from "./data-dir";

/** 配置目录：用户主目录下的 .moforge */
const CONFIG_DIR = dataPath();
/** 配置文件路径：~/.moforge/config.json */
const CONFIG_FILE = path.join(CONFIG_DIR, "config.json");

/* ==================== #226 原子写与损坏现场保留（墨桥 D-06） ====================
 * 原实现直接 fs.writeFile 覆写：写到一半断电/崩溃会留下半截 JSON，下次启动整份配置读不出来；
 * 而 load() 解析失败又会静默回退默认值，用户一进设置页保存就把原配置整体覆盖 —— 双重丢数据。
 * 这里补三件事：① tmp + fsync + rename 原子替换（Windows 占用重试）；② 写前轮转 config.json.bak；
 * ③ 损坏文件改名保留为 config.corrupt-<时间>.json，并优先尝试用 .bak 恢复。
 */

/** 存在性判定（不抛错）。 */
async function fileExists(file: string): Promise<boolean> {
  try {
    await fs.access(file);
    return true;
  } catch {
    return false;
  }
}

/** 损坏现场保留名：config.corrupt-20261113160500.json（秒级时间戳，便于手工抢救）。 */
function corruptPath(): string {
  const ts = new Date().toISOString().replace(/[-:]/g, "").replace("T", "").slice(0, 14);
  return path.join(CONFIG_DIR, `config.corrupt-${ts}.json`);
}

/** 原子写：tmp 写入 → fsync → rename 替换；rename 被占用（EPERM/EBUSY）按梯度重试。 */
async function writeJsonAtomic(file: string, content: string): Promise<void> {
  const tmp = `${file}.${process.pid}.tmp`;
  const handle = await fs.open(tmp, "w", 0o600);
  try {
    await handle.writeFile(content, "utf-8");
    await handle.sync(); // 数据与元数据落盘，避免「文件存在但内容为空」
  } finally {
    await handle.close();
  }
  for (let attempt = 0; ; attempt++) {
    try {
      await fs.rename(tmp, file);
      return;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code ?? "";
      const retriable = code === "EPERM" || code === "EBUSY" || code === "EACCES";
      if (attempt >= 4 || !retriable) {
        await fs.rm(tmp, { force: true }).catch(() => undefined);
        throw err;
      }
      await new Promise((resolve) => setTimeout(resolve, 40 * (attempt + 1)));
    }
  }
}

type ConfigReadResult =
  | { kind: "ok"; data: StoredConfig }
  | { kind: "missing" }
  | { kind: "broken"; message: string };

/** 读取并解析配置：区分「不存在」与「损坏」，由调用方决定回退策略（不能一律当默认）。 */
async function readJsonFile(file: string): Promise<ConfigReadResult> {
  let raw: string;
  try {
    raw = await fs.readFile(file, "utf-8");
  } catch {
    return { kind: "missing" };
  }
  try {
    // 兼容 BOM：Windows 记事本另存会带 U+FEFF，JSON.parse 直接报 Unexpected token
    return { kind: "ok", data: JSON.parse(raw.replace(/^\uFEFF/, "")) as StoredConfig };
  } catch (err) {
    return { kind: "broken", message: (err as Error).message };
  }
}


/** 持久化形态下的单个模型供应商配置（apiKey 以加密形式存储） */
interface StoredProvider {
  baseURL: string;
  apiKey: string;
  model: string;
  description?: string;
}

/** 持久化形态下的整体配置：活跃供应商 ID + 供应商表 + Agent 参数 */
interface StoredConfig {
  activeProvider: string;
  providers: Record<string, StoredProvider>;
  agent?: { maxTurns: number; toolTimeout: number };
  /**
   * 默认工作空间根目录（WORKSPACE_ROOT，§2.2）。
   *
   * 未配置时由 web 端解析为 `<项目仓库根>/workspace/`（开发期），
   * 打包发布后用户可通过本字段手动指定（如 `D:/my-agent-workspace`）。
   */
  workspaceRoot?: string;
}

/**
 * 磁盘上 providers 的形态。同一份 `~/.moforge/config.json` 有两个写入方：
 * - web/桌面端（web/server/routes/config.ts）存**数组** `[{id,name,baseURL,apiKey,model,...}]`，apiKey 明文 + 0600；
 * - core/CLI 历史实现存 **Record** `{ id: {baseURL,apiKey,model} }`，apiKey 加密。
 * 若 CLI 按自己的 Record 覆写服务端写的文件，服务端 `mergeProviders` 会把 providers 当空数组 →
 * 用户自定义模型（如墨桥写入的 mobridge-*）连同自填 baseURL/model 全部丢失。
 * 因此：**写入时原样沿用文件既有形态与编码**，谁写都不改变对方的约定。
 */
type ProvidersFormat = "record" | "array";

export class ConfigPersistence {
  private config: StoredConfig | null = null;
  /** 磁盘 providers 形态（load 时探测，save 时沿用）；无文件时按产品主形态（数组）新建。 */
  private providersFormat: ProvidersFormat = "array";
  /** apiKey 是否加密落盘：与文件既有约定一致，跨端写入不改编码方式。 */
  private encryptKeys = false;

  /**
   * 从 ~/.moforge/config.json 加载配置。
   * 文件不存在 → 默认配置；文件损坏 → 保留现场并尝试 .bak 恢复（不静默当默认值）。
   */
  async load(): Promise<StoredConfig> {
    if (this.config) return this.config;

    try {
      await fs.mkdir(CONFIG_DIR, { recursive: true });
    } catch {
      /* 目录建不出来时由后续读写各自报错，不阻断加载流程 */
    }

    const main = await readJsonFile(CONFIG_FILE);
    if (main.kind === "ok") {
      this.config = this.decode(main.data);
      return this.config;
    }

    if (main.kind === "broken") {
      // 关键：损坏时**不能**静默当默认值 —— 上层拿默认值再 save() 会把用户配置整体覆盖掉。
      const keptAs = await this.preserveCorrupt();
      const bak = await readJsonFile(`${CONFIG_FILE}.bak`);
      if (bak.kind === "ok") {
        console.warn(
          `[moforge] config.json 解析失败（${main.message}），已从 config.json.bak 恢复；损坏副本：${keptAs ?? "保留失败"}`,
        );
        this.config = this.decode(bak.data);
        return this.config;
      }
      console.error(
        `[moforge] config.json 解析失败（${main.message}）且无可用备份，本次回退默认配置；损坏副本：${keptAs ?? "保留失败"}`,
      );
    }

    this.config = this.defaultConfig();
    return this.config;
  }

  /**
   * 保存配置到 ~/.moforge/config.json（原子写 + 写前备份 + 写后读比对）。
   */
  async save(config: StoredConfig): Promise<void> {
    await fs.mkdir(CONFIG_DIR, { recursive: true });
    const providers: Record<string, StoredProvider & { id?: string }> = {};
    for (const key of Object.keys(config.providers)) {
      const p = { ...config.providers[key] } as StoredProvider & { id?: string };
      // 明文（不含 ':' 且非 ollama 占位）落盘前加密 —— 仅限「本端既有文件就是加密形态」的情况。
      // 服务端写的文件是明文 + 0600 权限，若在这里加密，服务端会把密文当密钥发出去 → 全线鉴权失败。
      if (this.encryptKeys && p.apiKey && p.apiKey !== "ollama" && !p.apiKey.includes(":")) {
        try {
          p.apiKey = encryptApiKey(p.apiKey);
        } catch {
          /* 加密失败则退化存明文，不阻断保存 */
        }
      }
      providers[key] = p;
    }

    // 按磁盘既有形态回写（数组 = web/桌面端，Record = 早期 CLI），不改变对方能读懂的约定
    const payload: Record<string, unknown> = { ...config };
    payload.providers =
      this.providersFormat === "array"
        ? Object.entries(providers).map(([id, p]) => ({ ...p, id: p.id ?? id }))
        : providers;
    const json = JSON.stringify(payload, null, 2);

    // 写前备份：旧文件轮转为 config.json.bak（坏文件也备份，便于事后抢救）
    await this.backupExisting();
    await writeJsonAtomic(CONFIG_FILE, json);

    // 二次读比对：确认落盘内容就是本次要写的内容，把「写了但没生效」从静默变成显式错误
    const written = await fs.readFile(CONFIG_FILE, "utf-8").catch(() => "");
    if (written !== json) {
      throw new Error("配置写入校验失败：落盘内容与预期不一致（请检查磁盘权限或文件占用）");
    }

    this.config = config; // 内存中保持明文
  }

  /** 写前备份：存在旧文件时复制为 config.json.bak；失败只告警，不阻断本次保存。 */
  private async backupExisting(): Promise<void> {
    if (!(await fileExists(CONFIG_FILE))) return;
    try {
      await fs.copyFile(CONFIG_FILE, `${CONFIG_FILE}.bak`);
    } catch (err) {
      console.warn(`[moforge] 备份 config.json 失败（继续写入）：${(err as Error).message}`);
    }
  }

  /** 把损坏的 config.json 改名保留（绝不删除），返回保留路径；失败返回 null。 */
  private async preserveCorrupt(): Promise<string | null> {
    const target = corruptPath();
    try {
      await fs.rename(CONFIG_FILE, target);
      return target;
    } catch {
      return null;
    }
  }

  /**
   * 把磁盘形态解码成内存形态：统一成 Record + apiKey 明文，并记住磁盘形态与编码约定供 save 回写。
   * 数组形态（服务端）每条自带 id/name 等字段，转 Record 时整条保留，回写即可原样还原。
   */
  private decode(config: StoredConfig): StoredConfig {
    const raw = config as unknown as { providers?: unknown };
    if (Array.isArray(raw.providers)) {
      this.providersFormat = "array";
      this.encryptKeys = false;
      const record: Record<string, StoredProvider> = {};
      for (const item of raw.providers) {
        if (!item || typeof item !== "object") continue;
        const entry = item as StoredProvider & { id?: unknown; name?: unknown };
        const id = String(entry.id ?? "").trim();
        if (!id) continue;
        record[id] = entry;
      }
      raw.providers = record;
    } else {
      this.providersFormat = "record";
      this.encryptKeys = true;
    }

    const providers = (
      raw.providers && typeof raw.providers === "object" ? raw.providers : {}
    ) as Record<string, StoredProvider>;
    for (const key of Object.keys(providers)) {
      const p = providers[key];
      // 加密形态恒为 "iv:authTag:ciphertext"（用 ':' 分隔三段），故含 ':' 即视为密文需还原；
      // 'ollama' 为本地占位密钥，永不加密
      if (p?.apiKey && p.apiKey !== "ollama" && p.apiKey.includes(":")) {
        try {
          p.apiKey = decryptApiKey(p.apiKey);
        } catch {
          /* 旧版明文格式，原样保留 */
        }
      }
    }
    config.providers = providers;
    return config;
  }

  /**
   * 获取当前活跃的 Provider 配置
   */
  async getActiveProvider(): Promise<StoredProvider> {
    const cfg = await this.load();
    const id = cfg.activeProvider || "deepseek";
    return cfg.providers[id] || this.defaultProvider();
  }

  /**
   * 列出所有已配置的 Provider
   */
  async listProviders(): Promise<Record<string, StoredProvider>> {
    const cfg = await this.load();
    return cfg.providers;
  }

  /**
   * 获取配置文件路径
   */
  getConfigPath(): string {
    return CONFIG_FILE;
  }

  /** 内置默认配置：deepseek 为主、ollama 为本地备选 */
  private defaultConfig(): StoredConfig {
    return {
      activeProvider: "deepseek",
      providers: {
        deepseek: {
          baseURL: "https://api.deepseek.com/v1",
          apiKey: "",
          model: "deepseek-chat",
          description: "DeepSeek 云端模型",
        },
        ollama: {
          baseURL: "http://localhost:11434/v1",
          apiKey: "ollama",
          model: "qwen2.5:7b",
          description: "本地 Ollama 模型",
        },
      },
    };
  }

  /** 内置默认供应商（当活跃供应商缺失时回退使用） */
  private defaultProvider(): StoredProvider {
    return {
      baseURL: "https://api.deepseek.com/v1",
      apiKey: "",
      model: "deepseek-chat",
      description: "DeepSeek 云端模型",
    };
  }
}

/** 全局共享的配置持久化单例 */
export const configStore = new ConfigPersistence();
