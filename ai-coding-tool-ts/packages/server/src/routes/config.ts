import { Router, Request, Response } from "express";
import { writeFile, readFile, mkdir } from "fs/promises";
import { join } from "path";
import { homedir } from "os";

const CONFIG_DIR = join(homedir(), ".ai-coding-tool");
const WEB_CONFIG_FILE = join(CONFIG_DIR, "web-settings.json");

interface ProviderConfig {
  id: string;
  name: string;
  baseURL: string;
  apiKey: string;
  model: string;
  description?: string;
}

interface WebSettings {
  activeProvider: string;
  providers: ProviderConfig[];
  theme: "dark" | "light";
  fontSize: number;
  maxTurns: number;
  toolTimeout: number;
}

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

async function loadSettings(): Promise<WebSettings> {
  try {
    await mkdir(CONFIG_DIR, { recursive: true });
    const raw = await readFile(WEB_CONFIG_FILE, "utf-8");
    return { ...defaultSettings, ...JSON.parse(raw) };
  } catch {
    return { ...defaultSettings };
  }
}

async function saveSettings(settings: WebSettings): Promise<void> {
  await mkdir(CONFIG_DIR, { recursive: true });
  await writeFile(WEB_CONFIG_FILE, JSON.stringify(settings, null, 2), "utf-8");
}

const router = Router();

router.get("/", async (_req: Request, res: Response) => {
  const config = await loadSettings();
  res.json({ config });
});

router.put("/", async (req: Request, res: Response) => {
  const current = await loadSettings();
  const updated = { ...current, ...req.body };
  await saveSettings(updated);
  res.json({ config: updated });
});

router.get("/defaults", (_req: Request, res: Response) => {
  res.json({ defaults: defaultSettings });
});

export default router;
