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

/** 配置目录：用户主目录下的 .mofang */
const CONFIG_DIR = dataPath();
/** 配置文件路径：~/.mofang/config.json */
const CONFIG_FILE = path.join(CONFIG_DIR, "config.json");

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

export class ConfigPersistence {
  private config: StoredConfig | null = null;

  /**
   * 从 ~/.mofang/config.json 加载配置。
   * 如果文件不存在，返回默认配置。
   */
  async load(): Promise<StoredConfig> {
    if (this.config) return this.config;

    try {
      await fs.mkdir(CONFIG_DIR, { recursive: true });
      const raw = await fs.readFile(CONFIG_FILE, "utf-8");
      this.config = JSON.parse(raw) as StoredConfig;
      // 解密所有 provider 的 apiKey（内存中始终保留明文，便于上层直接使用）
      for (const key of Object.keys(this.config.providers)) {
        const p = this.config.providers[key];
        // 加密形态恒为 "iv:authTag:ciphertext"（用 ':' 分隔三段），故含 ':' 即视为密文需还原；
        // 'ollama' 为本地占位密钥，永不加密
        if (p.apiKey && p.apiKey !== "ollama" && p.apiKey.includes(":")) {
          try {
            p.apiKey = decryptApiKey(p.apiKey);
          } catch {
            /* 旧版明文格式，原样保留 */
          }
        }
      }
    } catch {
      this.config = this.defaultConfig();
    }
    return this.config;
  }

  /**
   * 保存配置到 ~/.mofang/config.json
   */
  async save(config: StoredConfig): Promise<void> {
    await fs.mkdir(CONFIG_DIR, { recursive: true });
    // 加密所有非 ollama 的 apiKey
    const toSave = { ...config, providers: {} as Record<string, StoredProvider> };
    for (const key of Object.keys(config.providers)) {
      const p = { ...config.providers[key] };
      // 明文（不含 ':' 且非 ollama 占位）落盘前必须加密，避免 apiKey 明文写入磁盘文件
      if (p.apiKey && p.apiKey !== "ollama" && !p.apiKey.includes(":")) {
        try {
          p.apiKey = encryptApiKey(p.apiKey);
        } catch {
          /* 加密失败则退化存明文，不阻断保存 */
        }
      }
      toSave.providers[key] = p;
    }
    await fs.writeFile(CONFIG_FILE, JSON.stringify(toSave, null, 2), "utf-8");
    this.config = config; // 内存中保持明文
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
