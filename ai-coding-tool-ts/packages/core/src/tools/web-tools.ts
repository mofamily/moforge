import { execSync } from 'child_process';
import type { Tool } from '../index';

function fetchURL(url: string): string {
  try {
    const result = execSync(
      `curl -sL --max-time 15 -H "User-Agent: AI-Coding-Tool/0.1" "${url.replace(/"/g, '\\"')}"`,
      { encoding: 'utf-8', timeout: 20000, maxBuffer: 1024 * 1024 },
    );
    const text = result.substring(0, 8000);
    return text || '(empty response)';
  } catch (error: unknown) {
    const errMsg = error instanceof Error ? error.message : String(error);
    return `获取失败: ${errMsg}`;
  }
}

export const webFetchTool: Tool = {
  definition: {
    type: 'function',
    function: {
      name: 'web_fetch',
      description: '获取指定 URL 的内容并以纯文本返回（最多 8000 字符）',
      parameters: {
        type: 'object',
        properties: {
          url: {
            type: 'string',
            description: '要获取的网页 URL',
          },
        },
        required: ['url'],
      },
    },
  },
  riskLevel: 'moderate',
  requiresApproval: false,
  handler: async (params, context) => {
    const url = params.url as string;
    if (!url.startsWith('http://') && !url.startsWith('https://')) {
      return { success: false, output: '', error: '只支持 HTTP/HTTPS URL' };
    }
    const content = fetchURL(url);
    return { success: true, output: content };
  },
};

export const webSearchTool: Tool = {
  definition: {
    type: 'function',
    function: {
      name: 'web_search',
      description: '搜索公开网页并返回原始结果。适用于查找最新资讯、官方文档和技术问题解决方案',
      parameters: {
        type: 'object',
        properties: {
          query: {
            type: 'string',
            description: '搜索关键词',
          },
        },
        required: ['query'],
      },
    },
  },
  riskLevel: 'safe',
  requiresApproval: false,
  handler: async (params, _context) => {
    const query = params.query as string;
    try {
      const encoded = encodeURIComponent(query);
      const result = execSync(
        `curl -sL --max-time 10 "https://html.duckduckgo.com/html/?q=${encoded}" -H "User-Agent: Mozilla/5.0"`,
        { encoding: 'utf-8', timeout: 15000, maxBuffer: 512 * 1024 },
      );
      const lines = result
        .split('\n')
        .filter((l) => l.includes('result__snippet') || l.includes('result__url'))
        .map((l) => l.replace(/<[^>]+>/g, '').trim())
        .filter(Boolean);
      const summary = lines.slice(0, 20).join('\n') || '(no results)';
      return { success: true, output: summary };
    } catch (error: unknown) {
      const errMsg = error instanceof Error ? error.message : String(error);
      return { success: false, output: '', error: `搜索失败: ${errMsg}` };
    }
  },
};

export function createWebTools(): Tool[] {
  return [webFetchTool, webSearchTool];
}
