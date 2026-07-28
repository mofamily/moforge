/**
 * 应用配置相关类型（AppConfig / ConfigManager）
 */

import type { RiskLevel } from './tool';

export interface AppConfig {
  llm: {
    provider: 'openai' | 'anthropic' | 'deepseek' | 'qwen';
    apiKey: string;
    baseURL: string;
    model: string;
    maxTokens: number;
  };
  workspace: {
    allowedPaths: string[];
    excludePatterns: string[];
  };
  agent: {
    maxTurns: number;
    toolTimeout: number;
  };
  security: {
    blockedCommands: string[];
    requireApproval: RiskLevel[];
  };
}

export interface ConfigManager {
  load(): AppConfig;
  save(config: Partial<AppConfig>): void;
  get(key: string): unknown;
  set(key: string, value: unknown): void;
}

export { AppConfig as Config };
