// 墨坊家族能力：会话（实现内核声明的 FAMILY_API.mofang.sessions / sessionMessages）。
//
// 2026-12-08 用户定案：一个数据源=一个工作目录=一个会话，多次分片分析在同一会话内延续上下文。
// 家族语义（与 family-chat 同纪律）：
// - 墨坊不关心调用者是谁——对它而言就是「工作目录 + 会话 + 消息」；调用方归属（source）只用于记账留痕；
// - 幂等创建：同 workdir+title 已存在直接返回现有会话，杜绝每次分析新建工作空间；
// - 会话内消息：上下文取自会话历史（user/assistant），调用墨坊当前启用模型（activeProvider），
//   回复落库（消息进 sessions.db）——一个数据源的多次分析在同一段对话里累计；
// - 只用墨坊当前启用的模型；密钥只在服务端使用；任何失败以家族错误信封如实返回。

import express, { type Request, type Response, type Router } from "express";
import { randomUUID } from "crypto";
import { mkdirSync } from "fs";
import { isAbsolute, resolve } from "path";
import { FAMILY_API, FamilyError, envelope, type FamilyProductId } from "@mofamily/kernel";
import { getSessionManager, type Message } from "@moforge/core";
import { loadConfig } from "./routes/config.js";

const MAX_CONTENT_CHARS = 64_000;
const MAX_IN_FLIGHT = 4;
const UPSTREAM_TIMEOUT_MS = 150_000;

export interface SessionDependencies {
  loadConfig?: typeof loadConfig;
  fetchImpl?: typeof fetch;
}

function fail(message: string, status = 400, code = "invalid_request"): never {
  throw new FamilyError(message, status, code);
}

/** 工作目录归一：绝对路径、统一斜杠、去尾斜杠——幂等创建与列表过滤的同一把尺。 */
function normalizeWorkdir(value: unknown): string {
  const raw = typeof value === "string" ? value.trim() : "";
  if (!raw || !isAbsolute(raw)) fail(`workdir 必须是绝对路径（收到：${raw || "空"}）`);
  return resolve(raw).replace(/\\/g, "/").replace(/\/+$/, "");
}

function sameDir(a: string, b: string): boolean {
  return a.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase() === b.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
}

/** 解析当前启用 provider（与 family-chat 同源逻辑）：不合法直接 503 家族错误。 */
function resolveProvider(deps: SessionDependencies) {
  const config = (deps.loadConfig ?? loadConfig)();
  const provider = config.providers.find((item: any) => item?.id === config.activeProvider) ?? config.providers[0] as any;
  if (!provider?.baseURL) fail("墨坊尚未配置模型提供方——请先在墨坊设置页配置", 503, "not_configured");
  const model = String(provider.model ?? "").trim();
  if (!model) fail("墨坊当前提供方未指定模型——请先在墨坊设置页选择模型", 503, "not_configured");
  const apiKey = String(provider.apiKey ?? "");
  if (!apiKey || apiKey === "***" || apiKey.startsWith("****")) fail("墨坊当前提供方的密钥未配置", 503, "not_configured");
  return { baseURL: String(provider.baseURL).replace(/\/$/, ""), model, apiKey, providerId: String(provider.id) };
}

/** SessionMeta（camelCase）→ 家族会话记录（snake_case 信封字段）。 */
function toRecord(meta: { id: string; name?: string; projectPath?: string; createdAt?: string; updatedAt?: string; messageCount?: number }) {
  return {
    id: meta.id,
    title: meta.name ?? "",
    workdir: meta.projectPath ?? "",
    message_count: Number(meta.messageCount ?? 0),
    created_at: meta.createdAt ?? "",
    updated_at: meta.updatedAt ?? "",
  };
}

/** 组装模型上下文：会话历史里的 user/assistant 文本消息按序进出（家族会话只存纯文本消息）。 */
function toChatMessages(history: Message[], userContent: string): Array<{ role: "user" | "assistant"; content: string }> {
  const chat: Array<{ role: "user" | "assistant"; content: string }> = [];
  for (const m of history) {
    if ((m.role !== "user" && m.role !== "assistant") || typeof m.content !== "string" || !m.content.trim()) continue;
    chat.push({ role: m.role, content: m.content });
  }
  chat.push({ role: "user", content: userContent });
  return chat;
}

export function mountFamilySessions(
  router: Router,
  toRoutePath: (endpoint: string) => string = (endpoint) => endpoint,
  requireToken: (req: Request, res: Response, next: () => void) => void = (_req, _res, next) => next(),
  deps: SessionDependencies = {},
): void {
  const sessionManager = getSessionManager();
  let inFlight = 0; // 会话写是串行语义：家族会话消息并发上限（与 family-chat 同款）

  // GET /family/sessions?workdir=...：列出该工作目录下的全部会话（同目录多对话可切换）
  router.get(toRoutePath(FAMILY_API.mofang.sessions), requireToken, (req: Request, res: Response) => {
    const workdir = normalizeWorkdir(req.query.workdir);
    const sessions = sessionManager
      .listSessions()
      .filter((meta: any) => sameDir(String(meta.projectPath ?? ""), workdir))
      .map((meta: any) => toRecord(meta));
    res.json(envelope({ sessions }));
  });

  // POST /family/sessions：幂等创建（同 workdir+title 已存在 → 返回现有，existed=true）
  router.post(toRoutePath(FAMILY_API.mofang.sessions), requireToken, express.json({ limit: "1mb" }), (req: Request, res: Response) => {
    const body = (req.body ?? {}) as { workdir?: unknown; title?: unknown; source?: unknown };
    const workdir = normalizeWorkdir(body.workdir);
    const title = typeof body.title === "string" ? body.title.trim().slice(0, 120) : "";
    if (!title) fail("title 必填（1-120 字）——建议用数据源名，幂等键=workdir+title");
    const source = typeof body.source === "string" ? (body.source as FamilyProductId) : undefined;
    const existing = sessionManager
      .listSessions()
      .find((meta: any) => sameDir(String(meta.projectPath ?? ""), workdir) && meta.name === title);
    if (existing) {
      if (source) console.log(`[family/sessions] source=${source} 复用会话 ${existing.id}（${title}）`);
      res.json(envelope({ session: toRecord(existing), existed: true }));
      return;
    }
    // 目录不存在则创建（家族语义：工作目录由调用方管理，墨坊只是确保可绑定）
    try {
      mkdirSync(workdir, { recursive: true });
    } catch (err) {
      fail(`工作目录无法创建：${(err as Error).message}`, 503, "workdir_unavailable");
    }
    const id = sessionManager.generateId();
    sessionManager.saveSession(id, title, [], workdir, "unknown");
    const meta = sessionManager.getSessionMeta(id);
    if (!meta) fail("会话创建后无法读取——sessions.db 异常", 500, "session_store_error");
    if (source) console.log(`[family/sessions] source=${source} 创建会话 ${id}（${title} @ ${workdir}）`);
    res.json(envelope({ session: toRecord(meta), existed: false }));
  });

  // POST /family/sessions/:id/messages：会话内追加一条用户内容 → 模型回复（上下文=会话历史）→ 回复落库
  router.post(toRoutePath(FAMILY_API.mofang.sessionMessages), requireToken, express.json({ limit: "2mb" }), async (req: Request, res: Response): Promise<void> => {
    const respond = (status: number, payload: unknown): void => {
      res.status(status).json(envelope(payload));
    };
    try {
      const sessionId = String(req.params.id ?? "").trim();
      if (!sessionId) fail("会话 id 必填");
      const body = (req.body ?? {}) as { content?: unknown; temperature?: unknown; max_tokens?: unknown; source?: unknown };
      const content = typeof body.content === "string" ? body.content.trim() : "";
      if (!content || content.length > MAX_CONTENT_CHARS) fail(`content 必填（1-${MAX_CONTENT_CHARS} 字）`);
      const temperature = typeof body.temperature === "number" && body.temperature >= 0 && body.temperature <= 2 ? body.temperature : undefined;
      const maxTokens = typeof body.max_tokens === "number" && body.max_tokens >= 1 && body.max_tokens <= 8000 ? Math.floor(body.max_tokens) : undefined;
      const source = typeof body.source === "string" ? (body.source as FamilyProductId) : undefined;

      const meta = sessionManager.getSessionMeta(sessionId);
      if (!meta) fail(`会话不存在（${sessionId}）`, 404, "session_not_found");

      // 并发上限（与 family-chat 同款）：会话写是串行语义，超限直接 429
      if (inFlight >= MAX_IN_FLIGHT) fail("墨坊会话通道繁忙，请稍后重试", 429, "busy");
      inFlight++;
      try {
        const { baseURL, model, apiKey, providerId } = resolveProvider(deps);
        const history = sessionManager.loadSession(sessionId);
        const chatMessages = toChatMessages(history, content);
        const userMsg: Message = { role: "user", content, id: `fam_${randomUUID()}`, timestamp: Date.now() };

        const response = await (deps.fetchImpl ?? fetch)(`${baseURL}/chat/completions`, {
          method: "POST",
          headers: { Authorization: `Bearer ${apiKey}`, "content-type": "application/json" },
          body: JSON.stringify({
            model,
            messages: chatMessages,
            ...(temperature !== undefined ? { temperature } : {}),
            ...(maxTokens !== undefined ? { max_tokens: maxTokens } : {}),
          }),
          signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
        });
        if (!response.ok) {
          const detail = (await response.text().catch(() => "")).slice(0, 200);
          fail(`模型服务返回 HTTP ${response.status}${detail ? `：${detail}` : ""}`, 502, "upstream_error");
        }
        const payload = (await response.json()) as {
          choices?: Array<{ message?: { content?: string } }>;
          usage?: { prompt_tokens?: number; completion_tokens?: number };
        };
        const reply = payload.choices?.[0]?.message?.content ?? "";
        if (!reply) fail(`模型（${model}）返回了空内容`, 502, "empty_model_output");

        // 回复落库：user + assistant 两条消息进会话（家族会话消息统一纯文本）
        const assistantMsg: Message = { role: "assistant", content: reply, id: `fam_${randomUUID()}`, timestamp: Date.now() };
        sessionManager.saveSession(sessionId, meta.name, [...history, userMsg, assistantMsg], meta.projectPath, meta.model);
        const fresh = sessionManager.getSessionMeta(sessionId);
        if (source) {
          console.log(`[family/sessions] source=${source} 会话 ${sessionId}（${meta.name}）+1 轮，model=${model} chars=${reply.length}`);
        }
        respond(200, {
          content: reply,
          model,
          provider: providerId,
          ...(payload.usage ? { usage: payload.usage } : {}),
          session: toRecord(fresh ?? meta),
        });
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
  });
}
