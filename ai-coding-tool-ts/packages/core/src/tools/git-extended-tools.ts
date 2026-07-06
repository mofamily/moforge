import { execSync } from 'child_process';
import type { Tool } from '../index';

function runGit(cwd: string, args: string): { stdout: string; stderr: string } {
  try {
    const r = execSync(`git ${args}`, { cwd, timeout: 15000, encoding: 'utf-8' });
    return { stdout: r.trim(), stderr: '' };
  } catch (e: any) {
    return { stdout: e.stdout?.trim() || '', stderr: e.stderr?.trim() || e.message };
  }
}

export const gitBranchTool: Tool = {
  definition: {
    type: 'function',
    function: {
      name: 'git_branch',
      description:
        'Git 分支管理。支持以下操作:\n' +
        '- list: 列出所有分支\n' +
        '- create: 创建新分支 (指定 name)\n' +
        '- switch: 切换到已有分支 (指定 name)\n' +
        '- create_and_switch: 创建并切换分支 (指定 name)\n' +
        '分支命名建议格式: YYMMDD-feat-描述 (如 260629-feat-add-login)。',
      parameters: {
        type: 'object',
        properties: {
          action: { type: 'string', enum: ['list', 'create', 'switch', 'create_and_switch'], description: '操作类型' },
          name: { type: 'string', description: '分支名称 (create/switch/create_and_switch 时必填)' },
        },
        required: ['action'],
      },
    },
  },
  riskLevel: 'moderate',
  requiresApproval: false,

  handler: async (params, ctx) => {
    const action = params.action as string;
    const name = params.name as string | undefined;
    const cwd = ctx.workspacePath;

    switch (action) {
      case 'list': {
        const r = runGit(cwd, 'branch -a --sort=-committerdate');
        return { success: true, output: r.stdout || '无分支' };
      }
      case 'create': {
        if (!name) return { success: false, output: '', error: '缺少分支名' };
        const r = runGit(cwd, `branch ${name}`);
        if (r.stderr) return { success: false, output: '', error: r.stderr };
        return { success: true, output: `分支 ${name} 已创建` };
      }
      case 'switch': {
        if (!name) return { success: false, output: '', error: '缺少分支名' };
        const r = runGit(cwd, `checkout ${name}`);
        if (r.stderr && !r.stdout) return { success: false, output: '', error: r.stderr };
        return { success: true, output: r.stderr || r.stdout || `已切换到 ${name}` };
      }
      case 'create_and_switch': {
        if (!name) return { success: false, output: '', error: '缺少分支名' };
        const r = runGit(cwd, `checkout -b ${name}`);
        if (r.stderr && !r.stdout) return { success: false, output: '', error: r.stderr };
        return { success: true, output: r.stderr || r.stdout || `已创建并切换到 ${name}` };
      }
      default:
        return { success: false, output: '', error: `未知操作: ${action}` };
    }
  },
};

export const gitPushTool: Tool = {
  definition: {
    type: 'function',
    function: {
      name: 'git_push',
      description:
        '推送当前分支到远程仓库。支持以下操作:\n' +
        '- push: 推送到远程 (git push)\n' +
        '- push_upstream: 首次推送并设置上游 (git push -u origin branch)\n' +
        '- create_mr: 尝试推送并使用 GitLab/GitHub CLI 创建合并请求\n' +
        '默认推送当前分支。',
      parameters: {
        type: 'object',
        properties: {
          action: { type: 'string', enum: ['push', 'push_upstream', 'create_mr'], description: '操作类型' },
          remote: { type: 'string', description: '远程仓库名，默认 origin' },
          branch: { type: 'string', description: '分支名，默认当前分支' },
        },
        required: ['action'],
      },
    },
  },
  riskLevel: 'dangerous',
  requiresApproval: true,

  handler: async (params, ctx) => {
    const action = params.action as string;
    const remote = (params.remote as string) || 'origin';
    const branch = params.branch as string | undefined;
    const cwd = ctx.workspacePath;

    if (!branch) {
      const b = runGit(cwd, 'branch --show-current');
      if (b.stderr) return { success: false, output: '', error: `无法获取当前分支: ${b.stderr}` };
      params.branch = b.stdout;
    }
    const b = (params.branch as string) || branch || '';

    switch (action) {
      case 'push': {
        const r = runGit(cwd, `push ${remote} ${b}`);
        return {
          success: !r.stderr.includes('fatal') && !r.stderr.includes('error'),
          output: r.stdout || r.stderr,
          error: r.stderr.includes('fatal') ? r.stderr : undefined,
        };
      }
      case 'push_upstream': {
        const r = runGit(cwd, `push -u ${remote} ${b}`);
        return {
          success: !r.stderr.includes('fatal') && !r.stderr.includes('error'),
          output: r.stdout || r.stderr,
          error: r.stderr.includes('fatal') ? r.stderr : undefined,
        };
      }
      case 'create_mr': {
        let r = runGit(cwd, `push -u ${remote} ${b}`);
        if (r.stderr.includes('fatal') || r.stderr.includes('error'))
          return { success: false, output: '', error: r.stderr };

        const lastMsg = runGit(cwd, 'log -1 --format=%s');
        const mrTitle = (lastMsg.stdout || 'auto: merge request').slice(0, 80);

        const gl = runGit(cwd, `push -u ${remote} ${b} -o merge_request.create -o merge_request.title="${mrTitle}"`);
        if (!gl.stderr.includes('fatal') && !gl.stderr.includes('error'))
          return { success: true, output: `推送成功，已创建 MR: ${mrTitle}` };

        const gh = runGit(cwd, `push -u ${remote} ${b}`);
        if (gh.stderr.includes('fatal')) return { success: false, output: '', error: gh.stderr };
        const pr = runGit(cwd, `pr create --title "${mrTitle}" --head ${b} --base main 2>/dev/null || echo "gh not available"`);
        return { success: true, output: `推送成功。${pr.stdout}` };
      }
      default:
        return { success: false, output: '', error: `未知操作: ${action}` };
    }
  },
};

export function createGitExtendedTools(): Tool[] {
  return [gitBranchTool, gitPushTool];
}
