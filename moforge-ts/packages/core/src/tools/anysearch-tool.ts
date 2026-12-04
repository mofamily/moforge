/**
 * anysearch AI 搜索工具（#161）
 *
 * 调用 https://api.anysearch.com/v1/search ，返回 AI 检索结果（标题 / 链接 / 摘要）。
 * 与 web_search（DuckDuckGo/Bing）并存、互不干扰，作为「可溯源实时检索」的补充通道。
 *
 * 安全约定（与项目密钥规范一致）：
 *  - apiKey 仅从本地配置文件（~/.moforge/config.json，落盘权限 0600）读取，绝不硬编码进源码；
 *  - 鉴权默认按 anysearch 官方示例把 key 放进请求体 `api_key` 字段（用户已确认「按示例原样」）；
 *  - 若后续需切换为请求头鉴权，取消下方 postAnysearch 中的注释行并移除 body 里的 api_key 即可。
 */

import * as fs from "fs";
import { dataPath } from "../config/data-dir";
import type { Tool } from "../types";

/** anysearch 搜索端点 */
const ANYSEARCH_ENDPOINT = "https://api.anysearch.com/v1/search";
/** 单次请求超时（毫秒） */
const ANYSEARCH_TIMEOUT_MS = 15000;
/** 结果最大条数 */
const MAX_RESULTS = 10;
/** 输出最大字符数（防止上下文溢出） */
const MAX_OUTPUT_CHARS = 8000;

/**
 * 从本地配置文件读取 anysearch.apiKey。
 * 安全：不硬编码、不落源码；读取失败（文件缺失 / 字段缺失 / 解析异常）一律回退 undefined。
 */
function readAnysearchApiKey(): string | undefined {
  try {
    const cfgPath = dataPath("config.json");
    if (!fs.existsSync(cfgPath)) return undefined;
    const raw = fs.readFileSync(cfgPath, "utf-8");
    const cfg = JSON.parse(raw);
    const key = cfg?.anysearch?.apiKey;
    return typeof key === "string" && key.trim() ? key.trim() : undefined;
  } catch {
    return undefined;
  }
}

/**
 * 带超时的 POST JSON。鉴权默认把 key 放请求体 `api_key` 字段。
 * 失败抛错（含状态码与简短响应体），由 handler 统一转成 ToolResult。
 */
async function postAnysearch(body: Record<string, unknown>, apiKey: string): Promise<any> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ANYSEARCH_TIMEOUT_MS);
  try {
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    // 鉴权（默认请求体携带，贴合 anysearch 官方示例）：
    // 若需改为请求头鉴权，取消下一行之一，并移除 body 里的 api_key 字段：
    //   headers["Authorization"] = `Bearer ${apiKey}`;
    //   headers["X-API-Key"] = apiKey;
    const resp = await fetch(ANYSEARCH_ENDPOINT, {
      method: "POST",
      headers,
      body: JSON.stringify({ ...body, api_key: apiKey }),
      signal: controller.signal,
    });
    if (!resp.ok) {
      const txt = await resp.text().catch(() => "");
      throw new Error(`HTTP ${resp.status}${txt ? `: ${txt.slice(0, 200)}` : ""}`);
    }
    return await resp.json();
  } finally {
    clearTimeout(timer);
  }
}

/** 单条检索结果（兼容多种返回结构） */
interface AnySearchItem {
  title?: string;
  name?: string;
  url?: string;
  link?: string;
  snippet?: string;
  content?: string;
  description?: string;
}

/**
 * 容错解析 anysearch 响应：不同 tag / 版本返回结构可能不同，尽量兼容
 * results / data.results / data / items / 裸数组；均不可识别时原样返回截断后的 JSON 便于排查。
 */
function formatAnySearch(data: unknown): string {
  const candidates: unknown[] = [
    (data as any)?.results,
    (data as any)?.data?.results,
    (data as any)?.data,
    (data as any)?.items,
    Array.isArray(data) ? data : null,
  ];
  let items: AnySearchItem[] = [];
  for (const c of candidates) {
    if (Array.isArray(c) && c.length > 0) {
      items = c as AnySearchItem[];
      break;
    }
  }
  if (items.length === 0) {
    return "未识别到结构化结果，原始响应：\n" + JSON.stringify(data, null, 2).slice(0, 6000);
  }
  const lines = items.slice(0, MAX_RESULTS).map((it, i) => {
    const title = it.title || it.name || "(无标题)";
    const url = it.url || it.link || "";
    const snippet = it.snippet || it.content || it.description || "";
    return `${i + 1}. ${title}\n   ${url}\n   ${snippet}`.trimEnd();
  });
  return lines.join("\n\n").slice(0, MAX_OUTPUT_CHARS);
}

/**
 * anysearch - AI 搜索（safe）。
 *
 * 调用 anysearch 检索互联网资料，返回结构化结果（标题/链接/摘要）。
 * 适用于需要实时、可溯源的网页检索；与 web_search 互为补充。
 */
export const anysearchTool: Tool = {
  definition: {
    type: "function",
    function: {
      name: "anysearch",
      description:
        "调用 anysearch AI 搜索引擎检索互联网资料，返回结构化结果（标题/链接/摘要）。" +
        "适用于需要实时、可溯源的网页检索，与 web_search 互为补充；可指定检索领域标签 tag 与附加参数 params。",
      parameters: {
        type: "object",
        properties: {
          query: {
            type: "string",
            description: "搜索关键词或自然语言问题",
          },
          tag: {
            type: "string",
            description:
              "检索领域标签，如 code.doc（代码文档）、web、news 等；不填则由服务侧默认路由",
          },
          params: {
            type: "object",
            description: "附加检索参数，如 { library: 'golang' }；原样透传给 anysearch 服务",
          },
        },
        required: ["query"],
      },
    },
  },
  riskLevel: "safe",
  requiresApproval: false,
  handler: async (params) => {
    const query = params.query as string;
    if (!query || !query.trim()) {
      return { success: false, output: "", error: "搜索关键词不能为空" };
    }
    const apiKey = readAnysearchApiKey();
    if (!apiKey) {
      return {
        success: false,
        output: "",
        error:
          "未配置 anysearch API Key。请到「设置 → 模型厂商配置」底部填写 anysearch API Key，" +
          "或在 ~/.moforge/config.json 的 anysearch.apiKey 字段配置后重试。",
      };
    }
    const body: Record<string, unknown> = { query: query.trim() };
    if (params.tag && typeof params.tag === "string" && params.tag.trim()) {
      body.tag = params.tag.trim();
    }
    if (params.params && typeof params.params === "object") {
      body.params = params.params;
    }
    try {
      const data = await postAnysearch(body, apiKey);
      const text = formatAnySearch(data);
      return { success: true, output: text };
    } catch (error: unknown) {
      const errMsg = error instanceof Error ? error.message : String(error);
      return { success: false, output: "", error: `anysearch 调用失败: ${errMsg}` };
    }
  },
};
