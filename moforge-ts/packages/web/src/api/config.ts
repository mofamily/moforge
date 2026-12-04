/**
 * Config。
 *
 * 导出符号：configApi。
 */
import { api } from "./client";

/**
 * 单个模型提供商的配置项（如 OpenAI、本地 Ollama 等）。
 */
import type { ProviderConfig, AppConfig } from "./config-types";
export type { ProviderConfig, AppConfig } from "./config-types";

/**
 * 整个应用的运行时配置（持久化于后端，前端只读或局部更新）。
 */

/**
 * 配置相关接口：读取全量配置，或以局部字段增量更新配置。
 */
export const configApi = {
  /** 获取当前应用配置 */
  get: () => api.get<AppConfig>("/config"),
  /** 以局部字段增量更新配置（只传需要修改的字段即可） */
  update: (data: Partial<AppConfig>) => api.put<AppConfig>("/config", data),
};

