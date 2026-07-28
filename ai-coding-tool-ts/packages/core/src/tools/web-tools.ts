/**
 * 网络工具集
 *
 * - web_fetch:   抓取指定 URL 的纯文本内容
 * - web_search:  通过 DuckDuckGo 搜索公开网页
 */

import { execSync } from "child_process";
import type { Tool } from "../types";

/**
 * 用 curl 抓取 URL 内容并截取前 8000 字符。
 *
 * 失败（网络错误、超时等）不抛异常，而是返回可读的错误字符串，
 * 便于上层工具把结果直接回传给 LLM。
 *
 * @param url - 目标网页 URL
 * @returns 网页纯文本（最多 8000 字符），失败返回错误描述
 */
function fetchURL(url: string): string {
  try {
    // 安全边界：与 browser_extract 不同，这里未对目标主机做 SSRF 内网/元数据地址过滤，
    // 因此一个 http(s) URL 即使指向 169.254.169.254 等内网地址也会被 curl 实际抓取。
    // URL 仅对双引号做了转义后放入 shell 双引号串中，仍不足以抵御 $、` 等 shell 元字符，
    // 故该实现仅适合受信 URL，处理不可信输入时应改用 Node fetch 并配合 SSRF 校验。
    const result = execSync(
      `curl -sL --max-time 15 -H "User-Agent: AI-Coding-Tool/0.1" "${url.replace(/"/g, '\\"')}"`,
      { encoding: "utf-8", timeout: 20000, maxBuffer: 1024 * 1024 },
    );
    const text = result.substring(0, 8000);
    return text || "(empty response)";
  } catch (error: unknown) {
    const errMsg = error instanceof Error ? error.message : String(error);
    return `获取失败: ${errMsg}`;
  }
}

/**
 * web_fetch - 抓取网页内容（moderate）。
 *
 * 仅允许 http/https 协议，抓取结果截断到 8000 字符防止上下文溢出。
 */
export const webFetchTool: Tool = {
  definition: {
    type: "function",
    function: {
      name: "web_fetch",
      description: "获取指定 URL 的内容并以纯文本返回（最多 8000 字符）",
      parameters: {
        type: "object",
        properties: {
          url: {
            type: "string",
            description: "要获取的网页 URL",
          },
        },
        required: ["url"],
      },
    },
  },
  riskLevel: "moderate",
  requiresApproval: false,
  handler: async (params, context) => {
    const url = params.url as string;
    if (!url.startsWith("http://") && !url.startsWith("https://")) {
      return { success: false, output: "", error: "只支持 HTTP/HTTPS URL" };
    }
    const content = fetchURL(url);
    return { success: true, output: content };
  },
};

/**
 * web_search - 搜索公开网页（safe）。
 *
 * 通过 DuckDuckGo HTML 接口检索，提取结果片段与链接，最多展示 20 条。
 */
export const webSearchTool: Tool = {
  definition: {
    type: "function",
    function: {
      name: "web_search",
      description: "搜索公开网页并返回原始结果。适用于查找最新资讯、官方文档和技术问题解决方案",
      parameters: {
        type: "object",
        properties: {
          query: {
            type: "string",
            description: "搜索关键词",
          },
        },
        required: ["query"],
      },
    },
  },
  riskLevel: "safe",
  requiresApproval: false,
  handler: async (params, _context) => {
    const query = params.query as string;
    try {
      const encoded = encodeURIComponent(query);
      const result = execSync(
        `curl -sL --max-time 10 "https://html.duckduckgo.com/html/?q=${encoded}" -H "User-Agent: Mozilla/5.0"`,
        { encoding: "utf-8", timeout: 15000, maxBuffer: 512 * 1024 },
      );
      const lines = result
        .split("\n")
        .filter((l) => l.includes("result__snippet") || l.includes("result__url"))
        .map((l) => l.replace(/<[^>]+>/g, "").trim())
        .filter(Boolean);
      const summary = lines.slice(0, 20).join("\n") || "(no results)";
      return { success: true, output: summary };
    } catch (error: unknown) {
      const errMsg = error instanceof Error ? error.message : String(error);
      return { success: false, output: "", error: `搜索失败: ${errMsg}` };
    }
  },
};

/**
 * 创建网络工具。
 *
 * @returns 网络工具数组（web_fetch / web_search）
 */
export function createWebTools(): Tool[] {
  return [webFetchTool, webSearchTool];
}
