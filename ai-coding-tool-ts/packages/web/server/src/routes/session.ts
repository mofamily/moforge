import { Router } from "express";
import { agentService } from "../services/agent-service.js";

export const sessionRouter = Router();

const sessions = new Map<string, any>();

sessionRouter.get("/", (_req, res) => {
  res.json(Array.from(sessions.values()));
});

sessionRouter.post("/", (req, res) => {
  const { name, projectPath, model } = req.body;
  const id = crypto.randomUUID();
  const session = {
    id,
    name: name || `会话 ${sessions.size + 1}`,
    model: model || "unknown",
    projectPath: projectPath || "",
    messageCount: 0,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
  sessions.set(id, session);
  res.json(session);
});

sessionRouter.get("/:id", (req, res) => {
  const session = sessions.get(req.params.id);
  if (!session) return res.status(404).json({ error: "Session not found" });
  res.json(session);
});

sessionRouter.put("/:id", (req, res) => {
  const session = sessions.get(req.params.id);
  if (!session) return res.status(404).json({ error: "Session not found" });
  Object.assign(session, req.body, { updatedAt: new Date().toISOString() });
  res.json(session);
});

sessionRouter.delete("/:id", (req, res) => {
  sessions.delete(req.params.id);
  agentService.clearSession(req.params.id);
  res.json({ status: "deleted" });
});
