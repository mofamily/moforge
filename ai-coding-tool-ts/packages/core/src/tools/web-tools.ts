/**
 * 网络工具集
 *
 * - web_fetch:   抓取指定 URL 的纯文本内容
 * - web_search:  通过搜索引擎检索公开网页（先 DuckDuckGo，失败回退 Bing）
 * - anysearch:   调用 anysearch AI 搜索（可溯源实时检索，与 web_search 互补）
 *
 * 说明（#27 修复）：原实现用 `execSync("curl ...")` 调用系统 curl，
 * 在 Windows / 国内网络等环境下常因 curl 不存在或被墙而整体失败（"Command failed"）。
 * 现改为 Node 原生 `fetch`（Node 18+ 内置），移除对 curl 与 shell 转义的依赖；
 * 同时增加 SSRF 守卫（阻断内网 / 元数据地址），避免把不可信查询词拼进 shell。
 */

import * as dns from "dns";
import type { Tool } from "../types";
import { anysearchTool } from "./anysearch-tool";

/** 最大抓取字符数 */
const MAX_CHARS = 8000;
/** 单次请求超时（毫秒） */
const FETCH_TIMEOUT = 12000;
/** 重定向最大跳转次数（防止 SSRF 借重定向绕过初始校验） */
const MAX_REDIRECTS = 5;

/**
 * 判断 IPv4 字符串是否属于私有 / 回环 / 链路本地 / 保留段。
 * 覆盖：127/8、10/8、0/8、169.254/16、172.16/12、192.168/16、224+（组播/保留）。
 */
function isPrivateOrReservedIpv4(ip: string): boolean {
  const m = ip.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!m) return false;
  const a = Number(m[1]);
  const b = Number(m[2]);
  if (a === 127) return true; // 127.0.0.0/8
  if (a === 10) return true; // 10.0.0.0/8
  if (a === 0) return true; // 0.0.0.0/8
  if (a === 169 && b === 254) return true; // 169.254.0.0/16（含云元数据 169.254.169.254）
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
  if (a === 192 && b === 168) return true; // 192.168.0.0/16
  if (a >= 224) return true; // 组播 / 保留
  return false;
}

/** 判断 IPv6 字符串是否属于回环 / 链路本地 / ULA(fc00::/7) 等内网段。 */
function isPrivateOrReservedIpv6(ip: string): boolean {
  const bare = ip.replace(/^\[|\]$/g, "").toLowerCase();
  if (bare === "::1") return true;
  if (bare.startsWith("fe80:")) return true; // 链路本地
  if (bare.startsWith("fc") || bare.startsWith("fd")) return true; // ULA fc00::/7
  return false;
}

/**
 * 将各种 IP 字面量形式（点分十进制 / 十进制整型 / 十六进制）归一为点分十进制。
 * 例如 2130706433 -> 127.0.0.1，0x7f000001 -> 127.0.0.1，0 -> 0.0.0.0。
 * 无法识别为非点分字面量的普通域名返回 null（交由 DNS 解析分支）。
 */
function normalizeIpLiteral(host: string): string | null {
  const h = host.toLowerCase();
  // 点分十进制
  if (/^\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(h)) return h;
  // 纯十进制整型（单段）：0x7f000001 之外的另一种 SSRF 绕过写法
  if (/^\d+$/.test(h)) {
    const n = Number(h);
    if (n >= 0 && n <= 4294967295) {
      return `${(n >>> 24) & 255}.${(n >>> 16) & 255}.${(n >>> 8) & 255}.${n & 255}`;
    }
  }
  // 十六进制：0x7f000001
  if (/^0x[0-9a-f]+$/i.test(h)) {
    const n = parseInt(h, 16);
    if (!Number.isNaN(n) && n >= 0 && n <= 4294967295) {
      return `${(n >>> 24) & 255}.${(n >>> 16) & 255}.${(n >>> 8) & 255}.${n & 255}`;
    }
  }
  return null;
}

/**
 * SSRF 守卫：阻断指向内网 / 保留地址 / 云元数据端点的请求。
 * - 仅允许 http/https；
 * - 拦截 localhost / *.localhost / *.local；
 * - 识别 IP 字面量（点分 / 十进制整型 / 十六进制）并归入私有段；
 * - 对主机名做 DNS 解析，阻断解析到私有段的地址（best-effort，解析失败不阻断以防误伤公网）。
 * 不可信查询词不再拼进 shell，但 URL 本身仍可能指向内网，故在此拦截。
 */
async function isBlockedUrl(url: string): Promise<boolean> {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return true; // 非法 URL 直接拦截
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return true;
  const host = parsed.hostname.toLowerCase();
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local")) return true;

  // IPv6 字面量（含 ":"）先按字面量判定；**仅当确为 IPv6 字面量时才走此分支**，
  // 避免把 fc2.com / fda.gov / fdic.gov 等普通域名误判为内网。
  if (host.includes(":")) {
    if (isPrivateOrReservedIpv6(host)) return true;
  } else {
    // IPv4 / 整型 / 十六进制 IP 字面量
    const normalized = normalizeIpLiteral(host);
    if (normalized && isPrivateOrReservedIpv4(normalized)) return true;
  }

  // DNS 解析：阻断解析到私有/保留段的普通域名（防止 DNS rebinding / 指向内网）。
  // 解析失败（离线/正常公网抖动）不阻断，保持对正常公网抓取的兼容性。
  try {
    const addrs = await dns.promises.lookup(host, { all: true });
    for (const a of addrs) {
      if (a.family === 4) {
        if (isPrivateOrReservedIpv4(a.address)) return true;
      } else if (a.family === 6) {
        if (isPrivateOrReservedIpv6(a.address)) return true;
      }
    }
  } catch {
    /* 解析失败不阻断 */
  }
  return false;
}

/** 带超时的 fetch（手动处理重定向，跳转后重新校验），返回文本；失败返回可读错误串。 */
async function fetchText(url: string, userAgent = "AI-Coding-Tool/0.1"): Promise<string> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT);
  try {
    let current = url;
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      if (await isBlockedUrl(current)) {
        return `获取失败: 目标地址不可访问（内网/保留地址，已拦截）`;
      }
      const resp = await fetch(current, {
        headers: { "User-Agent": userAgent, Accept: "text/html,application/xhtml+xml,*/*" },
        redirect: "manual",
        signal: controller.signal,
      });
      // 3xx：手动跟随并重新校验 Location（防止借重定向绕过 SSRF 守卫）
      if (resp.status >= 300 && resp.status < 400) {
        const loc = resp.headers.get("location");
        if (!loc) return `获取失败: 重定向缺少 Location 头`;
        current = new URL(loc, current).toString();
        continue;
      }
      if (!resp.ok) return `获取失败: HTTP ${resp.status}`;
      const text = await resp.text();
      return text.substring(0, MAX_CHARS) || "(empty response)";
    }
    return `获取失败: 重定向次数过多（超过 ${MAX_REDIRECTS} 次）`;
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
 * @returns 网络工具数组（web_fetch / web_search / anysearch）
 */
export function createWebTools(): Tool[] {
  return [webFetchTool, webSearchTool, anysearchTool];
}
