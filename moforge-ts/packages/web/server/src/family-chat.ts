// 墨坊家族能力：通用模型调用（实现内核声明的 FAMILY_API.mofang.chat）。
//
// 家族统一通道（2026-12-07 用户定案：家族产品运行时模型调用一律走墨坊，墨桥只负责把免费模型写入墨坊）。
// 边界（与 refine 同纪律）：
// - messages 原样进出：墨坊不注入额外系统提示词、不改写消息——调用方（墨渠/墨库）对自己的提示词负责；
// - 不走 Agent 循环、不带工具、不写用户会话；
// - 只用墨坊当前启用的模型提供方（activeProvider），不允许调用方指定模型或密钥；密钥只在服务端使用；
// - 有并发上限与超时；任何失败都以家族错误信封如实返回，不编造结果。

import express, { type Request, type Response, type Router } from "express";
import { FAMILY_API, FamilyError, envelope, type FamilyChatRequest, type FamilyChatResult } from "@mofamily/kernel";
import { loadConfig } from "./routes/config.js";

const MAX_MESSAGES = 40;
// 单条消息字符上限（约 3MB UTF-8 中文）。超过则 **拒绝**（413），绝不静默截断——
// 截断会悄悄改变调用方（墨渠联网验证 / 墨库检索）的语义，宁可直接报错让调用方拆分。
// 现有最大载荷：墨渠验证 60k 字符（≈180KB）；1M 字符已留出 10 倍以上余量，同时挡住无意义的超大请求。
const MAX_MESSAGE_CHARS = 1_000_000;
// 请求体上限：文本通道 4MB 足够（当前最大载荷 <300KB）；若将来开放图片，再按单图 5-20MB 的行业上限单独调整。
const MAX_BODY_BYTES = "4mb";
const MAX_IN_FLIGHT = 4;
const UPSTREAM_TIMEOUT_MS = 150_000;

export interface ChatDependencies {
  loadConfig?: typeof loadConfig;
  fetchImpl?: typeof fetch;
}

function fail(message: string, status = 400, code = "invalid_request"): never {
  throw new FamilyError(message, status, code);
}

function text(value: unknown, max: number): string {
  return typeof value === "string" ? value.trim() : "";
}

/** 消息正文：超上限直接 413，不截断。 */
function messageContent(value: unknown, max: number, index: number): string {
  const body = typeof value === "string" ? value.trim() : "";
  if (body.length > max) fail(`第 ${index + 1} 条消息 ${body.length} 字符，超过单条上限 ${max}（未截断，请拆分后重试）`, 413, "payload_too_large");
  return body;
}

/** 校验入参：形状不对直接拒绝，不做猜测性修补。 */
export function parseChatRequest(body: unknown): FamilyChatRequest {
  const raw = (body && typeof body === "object" ? body : null) as Record<string, unknown> | null;
  if (!raw || !Array.isArray(raw.messages)) fail("messages 必须是数组");
  if (!raw.messages.length) fail("messages 不能为空");
  if (raw.messages.length > MAX_MESSAGES) fail(`messages 最多 ${MAX_MESSAGES} 条`);
  const messages = raw.messages.map((item, index) => {
    const message = (item && typeof item === "object" ? item : null) as Record<string, unknown> | null;
    const content = messageContent(message?.content, MAX_MESSAGE_CHARS, index);
    if (!content) fail(`第 ${index + 1} 条消息缺少 content`);
    const role = text(message?.role, 20);
    if (role !== "system" && role !== "user" && role !== "assistant") fail(`第 ${index + 1} 条消息的 role 非法（${role || "空"}）`);
    return { role: role as "system" | "user" | "assistant", content };
  });
  const temperature = typeof raw.temperature === "number" && raw.temperature >= 0 && raw.temperature <= 2 ? raw.temperature : undefined;
  const maxTokens = typeof raw.max_tokens === "number" && raw.max_tokens >= 1 && raw.max_tokens <= 8000 ? Math.floor(raw.max_tokens) : undefined;
  if (raw.model !== undefined) fail("不允许指定 model——家族统一通道只用墨坊当前启用的模型");
  // 调用方归属（2026-12-08 用户定案）：家族产品 id——墨坊用它把这次调用与来源产品（及其工作上下文）
  // 关联留痕；不改变 messages 原样进出、不读盘、不写用户会话的无状态纪律。
  const source = text(raw.source, 20);
  if (source && !(Object.keys(FAMILY_API) as string[]).includes(source)) fail(`source 非法（${source}）——须为家族产品 id`);
  return { messages, temperature, max_tokens: maxTokens, ...(source ? { source: source as FamilyChatRequest["source"] } : {}) };
}

/** 创建通用模型调用处理器（依赖可注入，供真实回环测试替换配置来源）。 */
export function createFamilyChatHandler(deps: ChatDependencies = {}) {
  let inFlight = 0;
  return async (req: Request, res: Response): Promise<void> => {
    const respond = (status: number, payload: unknown): void => {
      res.status(status).json(envelope(payload));
    };
    try {
      const request = parseChatRequest(req.body);
      if (inFlight >= MAX_IN_FLIGHT) fail(`墨坊模型通道繁忙（同时最多 ${MAX_IN_FLIGHT} 个），请稍后重试`, 429, "busy");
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
            messages: request.messages,
            ...(request.temperature !== undefined ? { temperature: request.temperature } : {}),
            ...(request.max_tokens !== undefined ? { max_tokens: request.max_tokens } : {}),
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
        const result: FamilyChatResult = { content, model, provider: String(provider.id) };
        // 来源留痕：家族调用按调用方产品记账（不写用户会话——与无状态纪律一致）
        if (request.source) console.log(`[family/chat] source=${request.source} model=${model} provider=${provider.id} chars=${content.length}`);
        respond(200, result);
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

/** JSON 解析器：超限/非法 JSON 用家族错误信封如实返回（而不是 express 默认的 HTML 错误页，调用方无法解析）。 */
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

/** 在家族路由上挂载通用模型调用端点（独立于全局 JSON 解析：家族路由挂载早于 express.json）。 */
export function mountFamilyChat(
  router: Router,
  toRoutePath: (endpoint: string) => string = (endpoint) => endpoint,
  requireToken: (req: Request, res: Response, next: () => void) => void = (_req, _res, next) => next(),
  deps: ChatDependencies = {},
): void {
  // 顺序固定：先验令牌，再解析请求体——未授权的请求不应占用解析与模型额度。
  router.post(toRoutePath(FAMILY_API.mofang.chat), requireToken, familyJson(MAX_BODY_BYTES), createFamilyChatHandler(deps));
}
