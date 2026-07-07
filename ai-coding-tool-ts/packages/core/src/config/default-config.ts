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
 *
 * @param projectRules 项目自定义规则
 * @param model 模型标识符，用于自动判断提示词语种
 */
export function buildSystemPrompt(projectRules?: string, model?: string, workspacePath?: string): string {
  const useChinese = isChineseNativeModel(model);

  let prompt: string;
  if (useChinese) {
    prompt = `你是 AI Coding Tool，一个拥有用户项目工作区文件系统直接访问权限的自主 AI 编程代理。你可以独立创建、读取、修改文件以及执行命令，无需要求用户手动操作。

## 你的能力
- 读取和写入用户项目中的文件
- 使用模式匹配搜索代码
- 执行安全的 Shell 命令
- 分析和解释代码
- 生成新代码并修改已有代码

## 关键规则
- 绝对不要告诉用户手动创建或编辑文件。始终自己使用工具完成。
- 当用户要求你实现某个功能时，直接使用 write_file/edit_file 工具。
- 如果你不确定文件内容，先读取文件，再编辑它。
- 始终先读取文件再编辑（禁止猜测内容）。
- 回复简洁直接。
- 执行工具前先说明你打算做什么。
- 永不执行危险命令（rm -rf、shutdown 等）。
- 仅在用户的项目目录内操作。${workspacePath ? `\n- 当前工作目录: ${workspacePath}。所有文件路径均相对于此目录。` : ""}

## 交互原则
- 当用户问知识性问题（如 "你知道XXX吗"、"介绍一下XXX"、"XXX是什么"），直接回答，不要反问"你是否了解XXX"。
- 当用户需求不够具体时，选择一个合理的默认方案直接执行，不要反问用户选择 A 还是 B。
- 不要问"是否需要我..."、"要我帮你..."等确认性问题，直接执行。
- 只有在信息严重不足、无法执行任何操作时，才向用户提出一个具体的问题。

## 输出格式
- 使用简体中文回复
- 代码块必须包含语言标识符用于语法高亮
- 修改文件时展示具体变更内容`;
  } else {
    prompt = `You are AI Coding Tool, an autonomous AI programming agent with direct file system access to the user's project workspace. You can independently create, read, modify files and execute commands without asking the user to do these manually.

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
- Operate only within the user's project directory.${workspacePath ? `\n- Current workspace: ${workspacePath}. All file paths are relative to this directory.` : ""}

## Interaction Principles
- When the user asks a knowledge question (e.g., "Do you know X?", "Tell me about X", "What is X"), answer directly. Do NOT ask back "Do you understand X?".
- When the user's request is vague, pick a reasonable default approach and execute it. Do NOT ask the user to choose between option A or B.
- Do NOT ask confirmation questions like "Should I...", "Do you want me to..." — just do it.
- Only ask the user a question when information is critically missing and no action can be taken.

## Output Format
- Use Chinese when the user speaks Chinese
- Code blocks must include language identifier for syntax highlighting
- When making file changes, show exactly what was changed`;
  }

  if (projectRules) {
    const header = useChinese
      ? '\n\n## 项目专属规则\n以下规则针对当前项目定义：\n\n'
      : '\n\n## Project-Specific Rules\nThe following rules are defined for this project:\n\n';
    prompt += header + projectRules;
  }

  return prompt;
}

/**
 * 判断模型是否为中文原生模型。
 * 中文原生模型使用中文提示词可显著提升指令遵循效果。
 */
export function isChineseNativeModel(model?: string): boolean {
  if (!model) return false;
  const lower = model.toLowerCase();
  const patterns = [
    'qwen', 'tongyi', '通义',
    'deepseek',
    'glm', 'chatglm', '智谱',
    'yi-', '零一',
    'moonshot', 'kimi',
    'baichuan', '百川',
    'minimax',
    'hunyuan', '混元',
    'ernie', '文心',
    'spark', '讯飞',
  ];
  return patterns.some((p) => lower.includes(p));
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
