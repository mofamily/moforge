/**
 * 默认配置管理
 *
 * Phase 1 使用简单的 JSON 文件存储配置。
 * 后续 Phase 将迁移到完整的 Config Manager。
 *
 * 配置文件位置：~/.moforge/config.json（旧 ~/.ai-coding-tool 回退）或项目根 .moforgerc（兼容 .aitoolrc/.cursorrules）
 */

import type { AppConfig } from "../types";

/**
 * 默认应用配置
 *
 * 用户可以通过配置文件覆盖这些默认值。
 */
export const DEFAULT_CONFIG: AppConfig = {
  llm: {
    provider: "deepseek",
    apiKey: "",
    baseURL: "https://api.deepseek.com/v1",
    model: "deepseek-chat",
    maxTokens: 8192,
  },
  workspace: {
    allowedPaths: ["."],
    excludePatterns: ["node_modules/**", ".git/**", "dist/**", "build/**", "*.lock"],
  },
  agent: {
    // #187：默认不限制轮次（0）。这是 CLI 等「无设置界面」入口的唯一取值来源，
    // 与 Web 端设置默认值保持同一产品口径；安全兜底见熔断/停滞告警/用户中断。
    maxTurns: 0,
    toolTimeout: 120000, // 120 秒（毫秒）
  },
  security: {
    blockedCommands: [
      "rm -rf",
      "shutdown",
      "reboot",
      "mkfs",
      "dd if=",
      ":(){ :|:& };:", // fork bomb
    ],
    requireApproval: ["dangerous"],
  },
};
