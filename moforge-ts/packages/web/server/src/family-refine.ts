// 墨坊家族能力：内容梳理（实现内核声明的 FAMILY_API.mofang.refine）。
//
// 边界（接口契约的一部分，见内核 contracts.ts 的 ContentRefineRequest）：
// - 只重排入参里已有的知识点、生成摘要、过滤引用——提示词明确禁止新增事实；
// - 不走 Agent 循环、不带工具：因此不可能读写工作区文件，也不会写入用户会话；
// - 只用墨坊当前启用的模型提供方（配置里的 activeProvider），密钥只在服务端使用，绝不出现在响应里；
// - 有并发上限与超时；任何失败都以家族错误信封如实返回，不编造结果。

import express, { type Request, type Response, type Router } from "express";
import { FAMILY_API, FamilyError, envelope, type ContentRefineRequest, type ContentRefineResult } from "@mofamily/kernel";
import { loadConfig } from "./routes/config.js";

const MAX_POINTS = 200;
const MAX_CONTENT_CHARS = 2000;
const MAX_IN_FLIGHT = 2;
const UPSTREAM_TIMEOUT_MS = 150_000;

const SYSTEM_PROMPT = '你是墨坊的知识梳理助手。只能使用输入中的知识点和引用，不得新增事实、改写知识点或编造锚点。只输出 JSON：{"summary":"一段中文摘要","point_anchors":["原样锚点"],"references":[{"title":"标题","url":"输入中已有URL"}]}';

export interface RefineDependencies {
  loadConfig?: typeof loadConfig;
  fetchImpl?: typeof fetch;
}

function fail(message: string, status = 400, code = "invalid_request"): never {
  throw new FamilyError(message, status, code);
}

function text(value: unknown, max: number): string {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

/** 家族回传的 URL 只允许 http/https，避免 javascript: 等协议被当作可点击引用回传。 */
function httpUrl(value: unknown, max: number, label: string): string {
  const raw = text(value, max);
  if (!raw) return "";
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      fail(`${label} 只支持 http/https`);
    }
  } catch (error) {
    if (error instanceof FamilyError) throw error;
    fail(`${label} 不是合法 URL`);
  }
  return raw;
}

/** 校验入参：形状不对直接拒绝，不做猜测性修补。 */
export function parseRefineRequest(body: unknown): ContentRefineRequest {
  const raw = (body && typeof body === "object" ? body : null) as Record<string, unknown> | null;
  if (!raw || !Array.isArray(raw.points)) fail("points 必须是数组");
  if (!raw.points.length) fail("points 不能为空");
  if (raw.points.length > MAX_POINTS) fail(`points 最多 ${MAX_POINTS} 条`);
  const points = raw.points.map((item, index) => {
    const point = (item && typeof item === "object" ? item : null) as Record<string, unknown> | null;
    const content = text(point?.content, MAX_CONTENT_CHARS);
    if (!content) fail(`第 ${index + 1} 个知识点缺少 content`);
    return {
      anchor: text(point?.anchor, 500),
      content,
      verify_state: text(point?.verify_state, 40) || undefined,
      verify_url: httpUrl(point?.verify_url, 2000, `第 ${index + 1} 个知识点的 verify_url`) || null,
    };
  });
  return {
    title: text(raw.title, 500),
    source_url: httpUrl(raw.source_url, 2000, "source_url"),
    points,
  };
}

/** 提取模型输出里第一个配平的 JSON 对象（字符串感知，嵌套对象完整保留）。 */
export function extractJsonObject(source: string): string | null {
  const start = source.indexOf("{");
  if (start === -1) return null;
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < source.length; i++) {
    const ch = source[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === '"') inString = false;
    } else if (ch === '"') inString = true;
    else if (ch === "{") depth++;
    else if (ch === "}") {
      depth--;
      if (depth === 0) return source.slice(start, i + 1);
    }
  }
  return null;
}

/** 模型输出 → 结果：锚点与引用只保留入参里已有的值，其余一律丢弃。 */
export function toRefineResult(content: string, request: ContentRefineRequest, model: string, provider: string): ContentRefineResult {
  const jsonText = extractJsonObject(content);
  if (!jsonText) fail(`模型输出不含 JSON 对象（模型：${model}）——原文前 200 字：${content.slice(0, 200)}`, 502, "bad_model_output");
  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(jsonText) as Record<string, unknown>;
  } catch {
    fail(`模型输出不是合法 JSON（模型：${model}）——原文前 200 字：${content.slice(0, 200)}`, 502, "bad_model_output");
  }
  const anchors = new Set(request.points.map(point => point.anchor));
  const ordered = Array.isArray(parsed.point_anchors)
    ? [...new Set(parsed.point_anchors.map(value => String(value ?? "")))]
    : [];
  const pointAnchors = [...ordered.filter(anchor => anchors.has(anchor)), ...request.points.map(point => point.anchor).filter(anchor => !ordered.includes(anchor))];
  const allowedUrls = new Set(request.points.map(point => point.verify_url).filter((url): url is string => !!url));
  if (/^https?:\/\//i.test(request.source_url)) allowedUrls.add(request.source_url);
  const references = (Array.isArray(parsed.references) ? parsed.references : []).flatMap(item => {
    const value = (item && typeof item === "object" ? item : {}) as Record<string, unknown>;
    const url = text(value.url, 2000);
    return allowedUrls.has(url) ? [{ title: text(value.title, 160) || url, url }] : [];
  });
  return { summary: text(parsed.summary, 2000), point_anchors: pointAnchors, references, model, provider };
}

/** 创建内容梳理处理器（依赖可注入，供真实回环测试替换配置来源）。 */
export function createFamilyRefineHandler(deps: RefineDependencies = {}) {
  let inFlight = 0;
  return async (req: Request, res: Response): Promise<void> => {
    const respond = (status: number, payload: unknown): void => {
      res.status(status).json(envelope(payload));
    };
    try {
      const request = parseRefineRequest(req.body);
      if (inFlight >= MAX_IN_FLIGHT) fail(`墨坊内容梳理繁忙（同时最多 ${MAX_IN_FLIGHT} 个），请稍后重试`, 429, "busy");
      const config = (deps.loadConfig ?? loadConfig)();
      const provider = config.providers.find((item: any) => item?.id === config.activeProvider) ?? config.providers[0] as any;
      if (!provider?.baseURL) fail("墨坊尚未配置模型提供方——请先在墨坊设置页配置", 503, "not_configured");
      const model = String(provider.model ?? "").trim();
      if (!model) fail("墨坊当前提供方未指定模型——请先在墨坊设置页选择模型", 503, "not_configured");
      const apiKey = String(provider.apiKey ?? "");
      if (!apiKey || apiKey === "***" || apiKey.startsWith("****")) fail("墨坊当前提供方的密钥未配置", 503, "not_configured");

      inFlight++;
      try {
        const response = await (deps.fetchImpl ?? fetch)(`${String(provider.baseURL).replace(/\/$/, "")}/chat/completions`, {
          method: "POST",
          headers: { Authorization: `Bearer ${apiKey}`, "content-type": "application/json" },
          body: JSON.stringify({
            model,
            messages: [
              { role: "system", content: SYSTEM_PROMPT },
              { role: "user", content: JSON.stringify({ title: request.title, source_url: request.source_url, points: request.points }) },
            ],
            temperature: 0,
          }),
          signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
        });
        if (!response.ok) {
          const detail = (await response.text().catch(() => "")).slice(0, 200);
          fail(`模型服务返回 HTTP ${response.status}${detail ? `：${detail}` : ""}`, 502, "upstream_error");
        }
        const payload = (await response.json()) as { choices?: Array<{ message?: { content?: string } }> };
        const content = payload.choices?.[0]?.message?.content ?? "";
        if (!content) fail(`模型（${model}）返回了空内容`, 502, "empty_model_output");
        respond(200, toRefineResult(content, request, model, String(provider.id)));
      } finally {
        inFlight--;
      }
    } catch (error) {
      const status = (error as { status?: unknown })?.status;
      const code = (error as { code?: unknown })?.code;
      const timedOut = error instanceof Error && error.name === "TimeoutError";
      if (typeof status === "number") {
        respond(status, { error: { code: typeof code === "string" ? code : "error", message: (error as Error).message } });
      } else if (timedOut) {
        respond(504, { error: { code: "upstream_timeout", message: `模型服务在 ${UPSTREAM_TIMEOUT_MS / 1000}s 内未返回` } });
      } else {
        respond(502, { error: { code: "upstream_error", message: `模型服务调用失败：${(error as Error).message}` } });
      }
    }
  };
}

/** JSON 解析器：超长/非法 JSON 用家族错误信封返回，避免 express 默认 HTML 错误页破坏调用方解析。 */
function familyJson(limit: string) {
  const parser = express.json({ limit });
  return (req: Request, res: Response, next: () => void): void => {
    parser(req, res, (err?: unknown) => {
      if (!err) return next();
      const tooLarge = (err as { type?: string })?.type === "entity.too.large";
      res.status(tooLarge ? 413 : 400).json(envelope({
        error: {
          code: tooLarge ? "payload_too_large" : "invalid_json",
          message: tooLarge ? `请求体超过 ${limit} 上限（未截断——请拆分后重试）` : "请求体不是合法 JSON",
        },
      }));
    });
  };
}

/**
 * 在家族路由上挂载内容梳理端点（独立于全局 JSON 解析：家族路由挂载早于 express.json）。
 * toRoutePath 把内核声明的完整端点路径换算成挂载点之下的相对路径。
 */
export function mountFamilyRefine(
  router: Router,
  toRoutePath: (endpoint: string) => string = (endpoint) => endpoint,
  requireToken: (req: Request, res: Response, next: () => void) => void = (_req, _res, next) => next(),
  deps: RefineDependencies = {},
): void {
  // 顺序固定：先验令牌，再解析请求体——未授权的请求不应占用解析与模型额度。
  router.post(toRoutePath(FAMILY_API.mofang.refine), requireToken, familyJson("1mb"), createFamilyRefineHandler(deps));
}
