/**
 * Browser tools。
 *
 * 导出符号：browserExtractTool, createBrowserTools。
 */
import type { Tool } from "../types";

/**
 * 浏览器抽取工具（问题6/§4.6.2-1）。
 *
 * 轻量实现：用 Node 内置 fetch 抓取页面 HTML，按简单 CSS selector（tag/class/id）
 * 抽取文本内容，不引 puppeteer/playwright 等重依赖。截图/click/fill 留后续。
 */

/** 简易 HTML 标签剥离：把 <script>/<style> 整块删掉，再把剩余标签去壳留文本 */
function stripHtmlTags(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(/<style[\s\S]*?<\/style>/gi, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, " ")
    .trim();
}

/** 按 CSS selector 简单匹配抽取节点文本（支持 tag、.class、#id 三种基础选择器） */
function extractBySelector(html: string, selector: string): string[] {
  const results: string[] = [];
  // 简单选择器解析：tag / .class / #id
  const tagMatch = selector.match(/^(\w+)$/);
  const classMatch = selector.match(/^\.([\w-]+)$/);
  const idMatch = selector.match(/^#([\w-]+)$/);

  const regex = tagMatch
    ? new RegExp(`<${tagMatch[1]}[^>]*>([\\s\\S]*?)</${tagMatch[1]}>`, "gi")
    : classMatch
      ? new RegExp(
          `<\\w+[^>]*class="[^"]*\\b${classMatch[1]}\\b[^"]*"[^>]*>([\\s\\S]*?)</\\w+>`,
          "gi",
        )
      : idMatch
        ? new RegExp(`<\\w+[^>]*id="${idMatch[1]}"[^>]*>([\\s\\S]*?)</\\w+>`, "gi")
        : null;

  if (!regex) return [stripHtmlTags(html)];

  let m: RegExpExecArray | null;
  while ((m = regex.exec(html)) !== null) {
    results.push(stripHtmlTags(m[1]));
  }
  return results;
}

/**
 * RES-3：SSRF 防护。拒绝内网/回环/链路本地/云元数据等保留地址，
 * 防止 Agent 被诱导抓取 http://169.254.169.254（云元数据）或内网服务。
 */
function isPrivateOrBlockedHost(hostname: string): boolean {
  const h = hostname.toLowerCase();
  if (
    h === "localhost" ||
    h.endsWith(".localhost") ||
    h === "0.0.0.0" ||
    h === "::1" ||
    h === "[::1]"
  )
    return true;
  if (h.endsWith(".local") || h.endsWith(".internal") || h.endsWith(".svc")) return true;
  const m = h.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (m) {
    const a = parseInt(m[1], 10);
    const b = parseInt(m[2], 10);
    if (a === 10) return true; // 10.0.0.0/8
    if (a === 127) return true; // 127.0.0.0/8
    if (a === 0) return true; // 0.0.0.0/8
    if (a === 169 && b === 254) return true; // 169.254.0.0/16 链路本地（含 169.254.169.254 元数据）
    if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
    if (a === 192 && b === 168) return true; // 192.168.0.0/16
  }
  return false;
}

export const browserExtractTool: Tool = {
  definition: {
    type: "function",
    function: {
      name: "browser_extract",
      description:
        "抓取指定 URL 的网页并按 CSS selector 抽取文本内容（支持 tag/.class/#id 三种基础选择器）。不引重依赖，首版不支持 JS 渲染。",
      parameters: {
        type: "object",
        properties: {
          url: { type: "string", description: "要抓取的网页 URL（http/https）" },
          selector: {
            type: "string",
            description: 'CSS 选择器（如 "h1" / ".title" / "#content"），留空返回全文纯文本',
          },
        },
        required: ["url"],
      },
    },
  },
  riskLevel: "moderate",
  requiresApproval: false,
  handler: async (params) => {
    const url = params.url as string;
    const selector = (params.selector as string) || "";
    if (!url.startsWith("http://") && !url.startsWith("https://")) {
      return { success: false, output: "", error: "只支持 HTTP/HTTPS URL" };
    }
    // RES-3：拒绝内网/回环/链路本地/元数据地址，防止 SSRF
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      return { success: false, output: "", error: "URL 格式不合法" };
    }
    if (isPrivateOrBlockedHost(parsed.hostname)) {
      return {
        success: false,
        output: "",
        error: `目标主机 "${parsed.hostname}" 为内网/保留地址，已拒绝访问（SSRF 防护）`,
      };
    }
    try {
      // RES-3：抓取超时 + 响应体积上限，防止资源耗尽
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 20000);
      let res: Response;
      try {
        res = await fetch(url, {
          headers: { "User-Agent": "Mozilla/5.0 (compatible; AICodingTool/1.0)" },
          signal: controller.signal,
        });
      } finally {
        clearTimeout(timer);
      }
      if (!res.ok) return { success: false, output: "", error: `HTTP ${res.status}` };
      const len = Number(res.headers.get("content-length") || 0);
      if (len > 5 * 1024 * 1024) {
        return { success: false, output: "", error: "响应体积过大（>5MB），已拒绝" };
      }
      const html = await res.text();
      if (selector) {
        const items = extractBySelector(html, selector);
        return { success: true, output: JSON.stringify(items.slice(0, 50), null, 2) };
      }
      return { success: true, output: stripHtmlTags(html).slice(0, 8000) };
    } catch (err: any) {
      if (err?.name === "AbortError") {
        return { success: false, output: "", error: "抓取超时（20s）" };
      }
      return { success: false, output: "", error: err.message };
    }
  },
};

/** 创建浏览器工具集，当前仅包含 browser_extract（轻量网页抽取）。截图/点击等留待后续能力扩展。 */
export function createBrowserTools(): Tool[] {
  return [browserExtractTool];
}
