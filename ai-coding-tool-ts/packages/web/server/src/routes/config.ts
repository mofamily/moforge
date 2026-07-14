import { Router } from "express";
import { readFileSync, writeFileSync, existsSync, mkdirSync } from "fs";
import { join } from "path";
import { homedir } from "os";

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
 * @param config 要保存的配置对象
 */
function saveConfig(config: typeof defaultConfig) {
  if (!existsSync(CONFIG_DIR)) {
    mkdirSync(CONFIG_DIR, { recursive: true });
  }
  writeFileSync(CONFIG_PATH, JSON.stringify(config, null, 2), "utf-8");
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
