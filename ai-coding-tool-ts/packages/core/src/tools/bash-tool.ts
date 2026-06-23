/**
 * Bash 命令执行工具
 *
 * 允许 AI Agent 执行 Shell 命令。
 * 这是 AI 编程工具最强大的能力之一，也是最危险的。
 *
 * 安全措施：
 * 1. 命令黑名单（禁止 rm -rf、shutdown 等危险命令）
 * 2. 超时控制（默认 120 秒，防止命令卡死）
 * 3. 工作目录限制（命令在项目目录中执行）
 * 4. 输出截断（防止超长输出撑爆上下文窗口）
 *
 * 类比：类似 CI/CD 中的 script 步骤，但有安全防护。
 */

import { spawn } from 'child_process';
import type { Tool, ToolContext, ToolResult } from '../index';

/**
 * 危险命令黑名单。
 *
 * 这些命令模式如果出现在执行的命令中，将被拒绝执行。
 * 这是安全的第一道防线，防止 LLM 被诱导执行危险操作。
 *
 * 注意：黑名单只是基础防护，更严格的安全控制需要沙箱机制（Phase 3+）。
 */
const BLOCKED_PATTERNS = [
  /rm\s+-rf\s+\//,      // 删除根目录
  /rm\s+-rf\s+\~/ ,     // 删除用户目录
  /shutdown/,            // 关机
  /reboot/,              // 重启
  /mkfs/,                // 格式化磁盘
  /dd\s+if=/,            // 磁盘直接写入
  /chmod\s+777/,         // 危险的权限设置
  />\s*\/dev\/sda/,      // 写入磁盘设备
  /:\(\)\s*\{/,          // fork bomb
  /wget.*\|\s*sh/,       // 下载并执行脚本
  /curl.*\|\s*sh/,       // 下载并执行脚本
];

/**
 * 安全命令白名单。
 * 如果配置了白名单（非空数组），则只允许匹配白名单的命令，
 * 黑名单不再生效。白名单为空时，使用黑名单模式。
 */
const ALLOWED_PATTERNS: RegExp[] = [];

export const bashTool: Tool = {
  definition: {
    type: 'function' as const,
    function: {
      name: 'bash',
      description:
        '在项目目录中执行 Shell 命令。支持常见的 Linux 命令（ls、cat、grep、find、git、npm、mvn 等）。' +
        '注意：命令会在后台执行，结果通过 stdout 返回。禁止执行危险操作。',
      parameters: {
        type: 'object',
        properties: {
          command: {
            type: 'string',
            description: '要执行的 Shell 命令',
          },
          timeout: {
            type: 'number',
            description: '超时时间（秒），默认 120 秒',
          },
        },
        required: ['command'],
      },
    },
  },
  riskLevel: 'dangerous',
  requiresApproval: true, // 命令执行总是需要用户确认

  handler: async (
    params: Record<string, unknown>,
    context: ToolContext,
  ): Promise<ToolResult> => {
    const command = params.command as string;
    const timeoutSec = (params.timeout as number) || 120;

    // 安全检查：白名单模式 > 黑名单模式
    if (ALLOWED_PATTERNS.length > 0) {
      const allowed = ALLOWED_PATTERNS.some((p) => p.test(command));
      if (!allowed) {
        return {
          success: false,
          output: '',
          error: '命令不在安全白名单中。当前仅允许特定命令模式执行。',
        };
      }
    } else {
      for (const pattern of BLOCKED_PATTERNS) {
        if (pattern.test(command)) {
          return {
            success: false,
            output: '',
            error: `命令被安全策略拒绝。匹配到危险模式: ${pattern}`,
          };
        }
      }
    }

    return new Promise((resolve) => {
      let output = '';
      let errorOutput = '';
      let timedOut = false;

      /*
       * 使用 child_process.spawn 执行命令。
       *
       * spawn vs exec 的区别：
       * - exec：缓冲全部输出后返回（不适合大输出）
       * - spawn：流式处理 stdout/stderr（内存友好，适合大输出）
       *
       * 这里使用 spawn 因为命令可能产生大量输出。
       */
      const child = spawn(command, {
        shell: true,                     // 通过 shell 执行（支持管道、重定向等）
        cwd: context.workspacePath,      // 在项目目录中执行
        env: process.env,                // 继承当前环境变量
        timeout: timeoutSec * 1000,      // 超时（毫秒）
      });

      // 收集标准输出
      child.stdout.on('data', (data: Buffer) => {
        output += data.toString();
        // 输出截断：超过 50000 字符时截断
        // 防止超长输出占用太多 token
        if (output.length > 50000) {
          output = output.substring(0, 50000) + '\n... (输出已截断，共 50000 字符)';
          child.kill(); // 超长输出时终止进程
        }
      });

      // 收集错误输出
      child.stderr.on('data', (data: Buffer) => {
        errorOutput += data.toString();
      });

      // 进程结束
      child.on('close', (code) => {
        if (timedOut) return;

        const result: string[] = [];
        if (output) result.push(output.trim());
        if (errorOutput) result.push(`[stderr]\n${errorOutput.trim()}`);

        resolve({
          success: code === 0,
          output: result.join('\n\n') || '(命令执行完成，无输出)',
          metadata: { exitCode: code },
        });
      });

      // 处理错误（进程无法启动等）
      child.on('error', (err) => {
        resolve({
          success: false,
          output: '',
          error: `命令执行失败: ${err.message}`,
        });
      });

      // 超时处理
      if (timeoutSec > 0) {
        setTimeout(() => {
          if (!child.killed) {
            timedOut = true;
            child.kill();
            resolve({
              success: false,
              output: output.trim(),
              error: `命令执行超时 (${timeoutSec} 秒)`,
            });
          }
        }, timeoutSec * 1000);
      }
    });
  },
};
