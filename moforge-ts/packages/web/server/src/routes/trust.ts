/**
 * Trust。
 *
 * 导出符号：trustRouter。
 */
import { Router } from "express";
import { agentService } from "../services/agent-service.js";

/**
 * 信任管理路由（§4.8.2 授权渐进 / 「记住此授权」）。
 *
 * 用户在工具确认弹窗勾选「记住」后，授权按「工具名 + 风险类」写入 session-manager 的
 * trust_grants 表（全局生效，换会话/重启仍命中）。本路由提供查看与收回能力，
 * 解决此前「信任缓存只能累积、无法查看或撤销」的盲区。
 */
export const trustRouter: Router = Router();

/**
 * GET /list?sessionId= — 列出全部「记住的授权」。
 * sessionId 仅用于审计展示，命中本就全局生效（不依赖它）。
 */
trustRouter.get("/list", (_req, res) => {
  try {
    const sessionId = (typeof _req.query.sessionId === "string" ? _req.query.sessionId : "") || "";
    const grants = agentService.listTrustGrants(sessionId);
    res.json({ grants });
  } catch (err: any) {
    res.status(500).json({ error: err?.message || "list trust grants failed" });
  }
});

/**
 * DELETE /revoke — 收回一条「记住的授权」。
 * body: { sessionId?, toolName, riskClass }
 */
trustRouter.delete("/revoke", (req, res) => {
  try {
    const body = req.body || {};
    const toolName = body.toolName;
    const riskClass = body.riskClass;
    if (typeof toolName !== "string" || !toolName || typeof riskClass !== "string" || !riskClass) {
      return res.status(400).json({ error: "toolName 与 riskClass 为必填" });
    }
    agentService.revokeTrustGrant(body.sessionId || "", toolName, riskClass);
    res.json({ success: true });
  } catch (err: any) {
    res.status(500).json({ error: err?.message || "revoke trust grant failed" });
  }
});
