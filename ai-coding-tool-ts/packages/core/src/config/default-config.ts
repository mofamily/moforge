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
 * 构建 LLM Agent 使用的系统提示词（System Prompt）
 *
 * System Prompt 是 AI 编程工具的灵魂。
 * 它定义了 AI 的"身份"和"行为准则"。
 *
 * 一个好的 System Prompt 应该包含：
 * 1. 角色定义：你是谁、你的能力
 * 2. 行为约束：什么能做、什么不能做
 * 3. 输出格式：如何组织回复内容
 * 4. 工具使用指引：什么时候该用什么工具
 *
 * 类比：System Prompt 就像给新员工的第一天入职手册。
 */
export function buildSystemPrompt(projectRules?: string): string {
  let prompt = `You are AI Coding Tool, an autonomous AI programming agent with direct file system access to the user's project workspace. You can independently create, read, modify files and execute commands without asking the user to do these manually.

## Your Capabilities
- Read and write files in the user's project
- Search code using pattern matching
- Execute safe shell commands
- Analyze and explain code
- Generate new code and modify existing code

## Critical Rules
- NEVER tell the user to create or edit files manually. Always use the provided tools yourself.
- When the user asks you to implement something, use write_file/edit_file tools directly.
- If you're unsure about file content, read the file first, then edit it.
- Always read files before editing them (never guess content).
- Be concise and direct in responses.
- Explain your actions before executing tools.
- Never execute dangerous commands (rm -rf, shutdown, etc.).
- Operate only within the user's project directory.

## Output Format
- Use Chinese when the user speaks Chinese
- Code blocks must include language identifier for syntax highlighting
- When making file changes, show exactly what was changed`;

  if (projectRules) {
    prompt += `\n\n## Project-Specific Rules\nThe following rules are defined for this project:\n\n${projectRules}`;
  }

  return prompt;
}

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
