/**
 * App config。
 *
 * 导出符号：AppConfig。
 */
import type { RiskLevel } from "../tool";

/**
 * 应用配置：LLM / 工作区 / Agent / 安全四块。
 */
export interface AppConfig {
  llm: {
    provider: "openai" | "anthropic" | "deepseek" | "qwen"; // LLM 服务商
    apiKey: string;
    baseURL: string;
    model: string;
    maxTokens: number;
  };
  workspace: {
    allowedPaths: string[]; // 允许访问的工作区路径白名单
    excludePatterns: string[]; // 文件搜索/操作时的排除匹配模式（如 node_modules）
  };
  agent: {
    maxTurns: number; // Agent 单轮对话的最大思考-执行循环次数；0 = 不限制（#187）
    toolTimeout: number; // 单次工具调用的超时（毫秒）
  };
  security: {
    blockedCommands: string[]; // 一律禁止执行的命令（如 rm -rf）
    requireApproval: RiskLevel[]; // 达到这些风险等级的工具调用须走人工审批
  };
}
