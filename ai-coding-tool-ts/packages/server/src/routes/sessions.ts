/**
 * 会话路由 (/api/sessions) — 管理 Agent 会话的增删查。
 *
 * 会话元数据（名称、项目路径、模型、时间戳）由 @ai-tool/core 的 SessionManager 持久化，
 * 本路由仅作 REST 封装，不含对话消息内容。
 */

import { Router, Request, Response } from "express";
import { getSessionManager, type SessionMeta } from "@ai-tool/core";

const router: Router = Router();

/**
 * GET / — 列出全部会话。
 *
 * @param _req 请求对象（未使用）
 * @param res 响应对象，返回 { sessions }
 */
router.get("/", (_req: Request, res: Response) => {
  const manager = getSessionManager();
  const sessions = manager.listSessions();
  res.json({ sessions });
});

/**
 * POST / — 新建会话。
 *
 * 校验 name / projectPath / model 三要素齐全；服务端生成 id 并初始化空消息列表。
 *
 * @param req 请求对象，body 含 name、projectPath、model
 * @param res 响应对象，返回新建的 { session } 或 400
 */
router.post("/", (req: Request, res: Response) => {
  const { name, projectPath, model } = req.body;
  if (!name || !projectPath || !model) {
    res.status(400).json({ error: "缺少 name、projectPath 或 model 参数" });
    return;
  }
  const manager = getSessionManager();
  const id = manager.generateId();
  manager.saveSession(id, name, [], projectPath, model);
  const session: SessionMeta = {
    id,
    name,
    projectPath,
    model,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    messageCount: 0,
  };
  res.json({ session });
});

/**
 * GET /:id — 按 id 查询单个会话。
 *
 * @param req 请求对象，路径参数 id 为会话标识
 * @param res 响应对象，返回 { session } 或 404
 */
router.get("/:id", (req: Request, res: Response) => {
  const manager = getSessionManager();
  const sessions = manager.listSessions();
  const session = sessions.find((s) => s.id === req.params.id);
  if (!session) {
    res.status(404).json({ error: "会话不存在" });
    return;
  }
  res.json({ session });
});

/**
 * DELETE /:id — 删除指定会话。
 *
 * @param req 请求对象，路径参数 id 为会话标识
 * @param res 响应对象，返回 { success: true }
 */
router.delete("/:id", (req: Request, res: Response) => {
  const manager = getSessionManager();
  manager.deleteSession(req.params.id);
  res.json({ success: true });
});

export default router;
