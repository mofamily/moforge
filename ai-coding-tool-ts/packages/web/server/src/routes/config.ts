import { Router } from "express";
import { readFileSync, writeFileSync, existsSync, mkdirSync } from "fs";
import { join } from "path";
import { homedir } from "os";

export const configRouter = Router();

const CONFIG_DIR = join(homedir(), ".ai-coding-tool");
const CONFIG_PATH = join(CONFIG_DIR, "config.json");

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

function loadConfig(): typeof defaultConfig {
  try {
    if (existsSync(CONFIG_PATH)) {
      const raw = readFileSync(CONFIG_PATH, "utf-8");
      return { ...defaultConfig, ...JSON.parse(raw) };
    }
  } catch { /* use default */ }
  return { ...defaultConfig };
}

function saveConfig(config: typeof defaultConfig) {
  if (!existsSync(CONFIG_DIR)) {
    mkdirSync(CONFIG_DIR, { recursive: true });
  }
  writeFileSync(CONFIG_PATH, JSON.stringify(config, null, 2), "utf-8");
}

configRouter.get("/", (_req, res) => {
  res.json(loadConfig());
});

configRouter.put("/", (req, res) => {
  const merged = { ...loadConfig(), ...req.body };
  saveConfig(merged);
  res.json(merged);
});
