/**
 * 配置路由 (/api/config) — 管理浏览器端的 LLM 供应商与界面偏好。
 *
 * 配置以 JSON 文件持久化在用户主目录下（~/.moforge/web-settings.json），
 * 与 Agent Core 内部的会话存储相互独立，仅服务前端设置面板。
 */

import { Router, Request, Response } from "express";
import { writeFile, readFile, mkdir } from "fs/promises";
import { join } from "path";
import { homedir } from "os";
import { dataPath } from "@moforge/core";

// 配置根目录：用户级配置，与具体项目无关
const CONFIG_DIR = dataPath();
// 设置文件名：所有偏好集中存于此 JSON
const WEB_CONFIG_FILE = join(CONFIG_DIR, "web-settings.json");

/** 单个 LLM 供应商的连接配置 */
interface ProviderConfig {
  /** 供应商唯一标识（如 deepseek），用于切换激活供应商 */
  id: string;
  /** 展示名称 */
  name: string;
  /** API 基础地址（OpenAI 兼容格式） */
  baseURL: string;
  /** API 密钥（敏感信息，落盘时明文存储，需注意权限） */
  apiKey: string;
  /** 该供应商下默认使用的模型名 */
  model: string;
  /** 可选描述，用于设置面板展示 */
  description?: string;
}

/** 浏览器端持久化的整体设置 */
interface WebSettings {
  /** 当前激活的供应商 id */
  activeProvider: string;
  /** 已配置的供应商列表 */
  providers: ProviderConfig[];
  /** 界面主题 */
  theme: "dark" | "light";
  /** 编辑器字体大小 */
  fontSize: number;
  /** Agent 最大对话轮数上限 */
  maxTurns: number;
  /** 单次工具调用超时（秒） */
  toolTimeout: number;
}

// 出厂默认设置：首次运行或文件缺失时使用，包含常用供应商预设
const defaultSettings: WebSettings = {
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
      id: "ollama",
      name: "Ollama 千问",
      baseURL: "http://localhost:11434/v1",
      apiKey: "ollama",
      model: "qwen2.5:7b",
      description: "本地运行，免费",
    },
  ],
  theme: "dark",
  fontSize: 14,
  maxTurns: 30,
  toolTimeout: 120,
};

/**
 * 读取设置：优先返回磁盘文件，缺失或损坏时回退到默认设置。
 *
 * 失败安全：文件不存在或 JSON 解析失败时返回默认配置，不影响前端启动。
 *
 * @returns 合并默认值的当前设置
 */
async function loadSettings(): Promise<WebSettings> {
  try {
    await mkdir(CONFIG_DIR, { recursive: true });
    const raw = await readFile(WEB_CONFIG_FILE, "utf-8");
    return { ...defaultSettings, ...JSON.parse(raw) };
  } catch {
    // 文件缺失/解析失败：回退默认，保证前端总能拿到可用配置
    return { ...defaultSettings };
  }
}

/**
 * 保存设置到磁盘。
 *
 * 写前确保目录存在，使用 2 空格缩进便于人工可读与版本差异对比。
 *
 * @param settings 待持久化的完整设置对象
 */
async function saveSettings(settings: WebSettings): Promise<void> {
  await mkdir(CONFIG_DIR, { recursive: true });
  await writeFile(WEB_CONFIG_FILE, JSON.stringify(settings, null, 2), "utf-8");
}

const router: Router = Router();

/**
 * GET / — 读取当前设置。
 *
 * @param _req 请求对象（未使用）
 * @param res 响应对象，返回 { config }
 */
router.get("/", async (_req: Request, res: Response) => {
  const config = await loadSettings();
  res.json({ config });
});

/**
 * PUT / — 增量更新设置。
 *
 * 仅合并请求体提供的字段到现有设置（浅合并），随后落盘并返回最新配置。
 *
 * @param req 请求对象，body 为待合并的部分设置
 * @param res 响应对象，返回 { config: 更新后的设置 }
 */
router.put("/", async (req: Request, res: Response) => {
  const current = await loadSettings();
  const updated = { ...current, ...req.body };
  await saveSettings(updated);
  res.json({ config: updated });
});

/**
 * GET /defaults — 返回出厂默认设置。
 *
 * 供前端「恢复默认」或首次渲染时对比使用。
 *
 * @param _req 请求对象（未使用）
 * @param res 响应对象，返回 { defaults }
 */
router.get("/defaults", (_req: Request, res: Response) => {
  res.json({ defaults: defaultSettings });
});

export default router;
