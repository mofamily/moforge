import { Router } from "express";

export const configRouter = Router();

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

configRouter.get("/", (_req, res) => {
  res.json(defaultConfig);
});

configRouter.put("/", (req, res) => {
  Object.assign(defaultConfig, req.body);
  res.json(defaultConfig);
});
