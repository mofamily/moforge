import { Router, Request, Response } from "express";
import { getSessionManager, type SessionMeta } from "@ai-tool/core";

const router = Router();

router.get("/", (_req: Request, res: Response) => {
  const manager = getSessionManager();
  const sessions = manager.listSessions();
  res.json({ sessions });
});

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

router.delete("/:id", (req: Request, res: Response) => {
  const manager = getSessionManager();
  manager.deleteSession(req.params.id);
  res.json({ success: true });
});

export default router;
