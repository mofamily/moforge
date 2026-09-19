/**
 * 网络工具集
 *
 * - web_fetch:   抓取指定 URL 的纯文本内容
 * - web_search:  通过搜索引擎检索公开网页（先 DuckDuckGo，失败回退 Bing）
 *
 * 说明（#27 修复）：原实现用 `execSync("curl ...")` 调用系统 curl，
 * 在 Windows / 国内网络等环境下常因 curl 不存在或被墙而整体失败（"Command failed"）。
 * 现改为 Node 原生 `fetch`（Node 18+ 内置），移除对 curl 与 shell 转义的依赖；
 * 同时增加 SSRF 守卫（阻断内网 / 元数据地址），避免把不可信查询词拼进 shell。
 */

import type { Tool } from "../types";

/** 最大抓取字符数 */
const MAX_CHARS = 8000;
/** 单次请求超时（毫秒） */
const FETCH_TIMEOUT = 12000;

/**
 * SSRF 守卫：阻断指向内网 / 保留地址 / 云元数据端点的请求。
 * 不可信查询词不再拼进 shell，但 URL 本身仍可能指向内网，故在此拦截。
 */
function isBlockedUrl(url: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return true; // 非法 URL 直接拦截
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return true;
  const host = parsed.hostname.toLowerCase();
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local")) return true;
  // IPv6 回环 / 链路本地 / ULA(fc00::/7)：**仅当 host 确为 IPv6 字面量（含 ":"）时才判定**。
  // 修复：原写法 host.startsWith("fc")/"fd" 会把 fc2.com / fda.gov / fdic.gov 等普通域名误判为内网而拦截。
  if (host.includes(":")) {
    const bare = host.replace(/^\[|\]$/g, "").toLowerCase();
    if (bare === "::1" || bare.startsWith("fe80:") || bare.startsWith("fc") || bare.startsWith("fd")) return true;
  }
  // IPv4 私有 / 保留段
  const m = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (m) {
    const [a, b] = [Number(m[1]), Number(m[2])];
    if (a === 127) return true; // 127.0.0.0/8
    if (a === 10) return true; // 10.0.0.0/8
    if (a === 0) return true; // 0.0.0.0/8
    if (a === 169 && b === 254) return true; // 169.254.0.0/16（含云元数据 169.254.169.254）
    if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
    if (a === 192 && b === 168) return true; // 192.168.0.0/16
    if (a >= 224) return true; // 组播 / 保留
  }
  return false;
}

/** 带超时的 fetch，返回文本；失败返回可读错误串（不抛异常，便于上层回传 LLM）。 */
async function fetchText(url: string, userAgent = "AI-Coding-Tool/0.1"): Promise<string> {
  if (isBlockedUrl(url)) return `获取失败: 目标地址不可访问（内网/保留地址，已拦截）`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT);
  try {
    const resp = await fetch(url, {
      headers: { "User-Agent": userAgent, Accept: "text/html,application/xhtml+xml,*/*" },
      redirect: "follow",
      signal: controller.signal,
    });
    if (!resp.ok) return `获取失败: HTTP ${resp.status}`;
    const text = await resp.text();
    return text.substring(0, MAX_CHARS) || "(empty response)";
  } catch (error: unknown) {
    const errMsg = error instanceof Error ? error.message : String(error);
    return `获取失败: ${errMsg}`;
  } finally {
    clearTimeout(timer);
  }
}

/** 去除 HTML 标签并解码常见实体，得到可读纯文本。 */
function stripHtml(html: string): string {
  return html
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** 从一段 HTML 中提取搜索结果（标题 + 链接 + 摘要）。 */
interface SearchHit {
  title: string;
  url: string;
  snippet: string;
}

/** DuckDuckGo HTML 结果解析 */
function parseDuckDuckGo(html: string): SearchHit[] {
  const hits: SearchHit[] = [];
  const titleRe = /class="result__a"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/g;
  const snippetRe = /class="result__snippet"[^>]*>([\s\S]*?)<\/a>/g;
  const titles: { url: string; title: string }[] = [];
  let tm: RegExpExecArray | null;
  while ((tm = titleRe.exec(html))) {
    titles.push({ url: tm[1], title: stripHtml(tm[2]) });
  }
  const snippets: string[] = [];
  let sm: RegExpExecArray | null;
  while ((sm = snippetRe.exec(html))) {
    snippets.push(stripHtml(sm[1]));
  }
  titles.forEach((t, i) => {
    hits.push({ title: t.title, url: t.url, snippet: snippets[i] || "" });
  });
  return hits;
}

/** Bing 结果解析（作为 DuckDuckGo 不可达时的回退） */
function parseBing(html: string): SearchHit[] {
  const hits: SearchHit[] = [];
  const blockRe = /<li class="b_algo">([\s\S]*?)<\/li>/g;
  let bm: RegExpExecArray | null;
  while ((bm = blockRe.exec(html))) {
    const block = bm[1];
    const linkM = block.match(/<a[^>]+href="(https?:\/\/[^"]+)"/);
    if (!linkM) continue;
    const h2M = block.match(/<h2>([\s\S]*?)<\/h2>/);
    const title = h2M ? stripHtml(h2M[1]) : stripHtml(linkM[1]);
    const snipM =
      block.match(/<p class="b_lineclamp[^"]*">([\s\S]*?)<\/p>/) ||
      block.match(/<p>([\s\S]*?)<\/p>/);
    const snippet = snipM ? stripHtml(snipM[1]) : "";
    if (title) hits.push({ title, url: linkM[1], snippet });
  }
  return hits;
}

/** 合并两次检索结果并去重，最多保留 max 条。 */
function mergeHits(a: SearchHit[], b: SearchHit[], max = 10): SearchHit[] {
  const seen = new Set<string>();
  const out: SearchHit[] = [];
  for (const h of [...a, ...b]) {
    if (!h.url || seen.has(h.url)) continue;
    seen.add(h.url);
    out.push(h);
    if (out.length >= max) break;
  }
  return out;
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
  handler: async (params, _context) => {
    const url = params.url as string;
    if (!url.startsWith("http://") && !url.startsWith("https://")) {
      return { success: false, output: "", error: "只支持 HTTP/HTTPS URL" };
    }
    const content = await fetchText(url);
    const ok = !content.startsWith("获取失败");
    return { success: ok, output: content, error: ok ? undefined : content };
  },
};

/**
 * web_search - 搜索公开网页（safe）。
 *
 * 先请求 DuckDuckGo HTML 接口；若不可达（国内网络常见）则回退 Bing，
 * 两次结果合并去重后返回（标题 / 链接 / 摘要），最多 10 条。
 */
export const webSearchTool: Tool = {
  definition: {
    type: "function",
    function: {
      name: "web_search",
      description: "搜索公开网页并返回结果（标题/链接/摘要）。适用于查找最新资讯、官方文档和技术方案",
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
    if (!query || !query.trim()) {
      return { success: false, output: "", error: "查询关键词不能为空" };
    }
    const encoded = encodeURIComponent(query);
    let hits: SearchHit[] = [];
    // 主引擎：DuckDuckGo
    const ddg = await fetchText(`https://html.duckduckgo.com/html/?q=${encoded}`, "Mozilla/5.0");
    if (!ddg.startsWith("获取失败")) {
      hits = parseDuckDuckGo(ddg);
    }
    // 回退引擎：Bing（DuckDuckGo 不可达或结果为空时）
    if (hits.length === 0) {
      const bing = await fetchText(`https://www.bing.com/search?q=${encoded}`, "Mozilla/5.0");
      if (!bing.startsWith("获取失败")) {
        hits = parseBing(bing);
      }
    }
    if (hits.length === 0) {
      return {
        success: false,
        output: "",
        error: "搜索失败: 两个搜索引擎均不可用（可能网络受限），请检查网络后重试",
      };
    }
    const lines = hits.map(
      (h, i) => `${i + 1}. ${h.title}\n   ${h.url}\n   ${h.snippet}`,
    );
    return { success: true, output: lines.join("\n\n").slice(0, MAX_CHARS) };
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
