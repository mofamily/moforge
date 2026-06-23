import { execSync } from 'child_process';
import type { Tool } from '../index';

function runGit(args: string[], workspacePath: string): string {
  try {
    const result = execSync(`git ${args.join(' ')}`, {
      cwd: workspacePath,
      encoding: 'utf-8',
      timeout: 30000,
      maxBuffer: 1024 * 1024,
    });
    return result.trim() || '(no output)';
  } catch (error: unknown) {
    const errMsg = error instanceof Error ? error.message : String(error);
    return `Git 命令失败: ${errMsg}`;
  }
}

export const gitStatusTool: Tool = {
  definition: {
    type: 'function',
    function: {
      name: 'git_status',
      description: '查看 Git 仓库的当前状态（修改、暂存、未跟踪文件等）',
      parameters: {
        type: 'object',
        properties: {},
        required: [],
      },
    },
  },
  riskLevel: 'safe',
  requiresApproval: false,
  handler: async (_params, context) => ({
    success: true,
    output: runGit(['status', '--short'], context.workspacePath),
  }),
};

export const gitDiffTool: Tool = {
  definition: {
    type: 'function',
    function: {
      name: 'git_diff',
      description: '查看 Git 仓库中未暂存的更改（unified diff 格式）',
      parameters: {
        type: 'object',
        properties: {
          staged: {
            type: 'boolean',
            description: '是否只查看已暂存的更改（git diff --staged）',
          },
          file: {
            type: 'string',
            description: '只查看指定文件的更改（可选）',
          },
        },
        required: [],
      },
    },
  },
  riskLevel: 'safe',
  requiresApproval: false,
  handler: async (params, context) => {
    const args = ['diff'];
    if (params.staged) args.push('--staged');
    if (params.file) args.push('--', params.file as string);
    const output = runGit(args, context.workspacePath);
    return { success: true, output: output.length > 5000 ? output.substring(0, 5000) + '\n...(truncated)' : output };
  },
};

export const gitLogTool: Tool = {
  definition: {
    type: 'function',
    function: {
      name: 'git_log',
      description: '查看 Git 提交历史记录',
      parameters: {
        type: 'object',
        properties: {
          count: {
            type: 'number',
            description: '显示的提交数量（默认 10）',
          },
          file: {
            type: 'string',
            description: '只查看指定文件的提交历史（可选）',
          },
        },
        required: [],
      },
    },
  },
  riskLevel: 'safe',
  requiresApproval: false,
  handler: async (params, context) => {
    const count = (params.count as number) || 10;
    const args = ['log', `-${Math.min(count, 50)}`, '--oneline', '--decorate'];
    if (params.file) args.push('--', params.file as string);
    const output = runGit(args, context.workspacePath);
    return { success: true, output };
  },
};

export function createGitTools(): Tool[] {
  return [gitStatusTool, gitDiffTool, gitLogTool];
}
