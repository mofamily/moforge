import { Router } from "express";
import { agentService } from "../services/agent-service.js";
import { getSessionManager } from "@ai-tool/core";

export const sessionRouter = Router();

const sessionManager = getSessionManager();

sessionRouter.get("/", (_req, res) => {
  res.json(sessionManager.listSessions());
});

sessionRouter.post("/", (req, res) => {
  const { name, projectPath, model } = req.body;
  const id = sessionManager.generateId();
  sessionManager.saveSession(
    id,
    name || `会话 ${sessionManager.listSessions().length + 1}`,
    [],
    projectPath || "",
    model || "unknown",
  );
  const meta = sessionManager.getSessionMeta(id);
  res.json(meta);
});

sessionRouter.get("/:id", (req, res) => {
  const meta = sessionManager.getSessionMeta(req.params.id);
  if (!meta) return res.status(404).json({ error: "Session not found" });
  res.json(meta);
});

sessionRouter.put("/:id", (req, res) => {
  const meta = sessionManager.getSessionMeta(req.params.id);
  if (!meta) return res.status(404).json({ error: "Session not found" });
  const messages = sessionManager.loadSession(req.params.id);
  sessionManager.saveSession(
    req.params.id,
    req.body.name ?? meta.name,
    messages,
    req.body.projectPath ?? meta.projectPath,
    req.body.model ?? meta.model,
  );
  res.json(sessionManager.getSessionMeta(req.params.id));
});

sessionRouter.delete("/:id", (req, res) => {
  sessionManager.deleteSession(req.params.id);
  agentService.clearSession(req.params.id);
  res.json({ status: "deleted" });
});
