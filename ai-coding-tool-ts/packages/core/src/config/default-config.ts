/**
 * 默认配置管理
 *
 * Phase 1 使用简单的 JSON 文件存储配置。
 * 后续 Phase 将迁移到完整的 Config Manager。
 *
 * 配置文件位置：~/.ai-coding-tool/config.json 或项目根目录 .aitoolrc
 */

import type { AppConfig } from '../index';

/**
 * 默认应用配置
 *
 * 用户可以通过配置文件覆盖这些默认值。
 */
export const DEFAULT_CONFIG: AppConfig = {
  llm: {
    provider: 'deepseek',
    apiKey: '',
    baseURL: 'https://api.deepseek.com/v1',
    model: 'deepseek-chat',
    maxTokens: 8192,
  },
  workspace: {
    allowedPaths: ['.'],
    excludePatterns: [
      'node_modules/**',
      '.git/**',
      'dist/**',
      'build/**',
      '*.lock',
    ],
  },
  agent: {
    maxTurns: 30,
    toolTimeout: 120000, // 120 秒（毫秒）
  },
  security: {
    blockedCommands: [
      'rm -rf',
      'shutdown',
      'reboot',
      'mkfs',
      'dd if=',
      ':(){ :|:& };:', // fork bomb
    ],
    requireApproval: ['dangerous'],
  },
};
