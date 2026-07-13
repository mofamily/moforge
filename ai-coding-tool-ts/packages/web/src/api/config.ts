import { api } from "./client";

/**
 * 单个模型提供商的配置项（如 OpenAI、本地 Ollama 等）。
 */
export interface ProviderConfig {
  /** 提供商唯一标识，用于区分不同条目 */
  id: string;
  /** 展示名称，如 "OpenAI" */
  name: string;
  /** 服务基址，如 https://api.openai.com/v1 */
  baseURL: string;
  /** 访问密钥 */
  apiKey: string;
  /** 默认使用的模型名 */
  model: string;
  /** 可选的描述说明 */
  description?: string;
}

/**
 * 整个应用的运行时配置（持久化于后端，前端只读或局部更新）。
 */
export interface AppConfig {
  /** 所有可选的模型提供商列表 */
  providers: ProviderConfig[];
  /** 当前选中的提供商 id（对应 `providers` 中的一项） */
  activeProvider: string;
  /** 单次任务允许的最大对话轮数，防止 Agent 无限循环 */
  maxTurns: number;
  /** 单个工具调用的超时时间（毫秒） */
  toolTimeout: number;
  /** UI 字体大小（像素） */
  fontSize: number;
  /** 界面主题 */
  theme: "dark" | "light";
}

/**
 * 配置相关接口：读取全量配置，或以局部字段增量更新配置。
 */
export const configApi = {
  /** 获取当前应用配置 */
  get: () => api.get<AppConfig>("/config"),
  /** 以局部字段增量更新配置（只传需要修改的字段即可） */
  update: (data: Partial<AppConfig>) => api.put<AppConfig>("/config", data),
};
