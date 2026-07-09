import { Router } from "express";
import { mkdirSync, existsSync } from "fs";
import { join } from "path";
import { agentService } from "../services/agent-service.js";
import { getSessionManager } from "@ai-tool/core";
import { setWorkspaceForSession, deleteWorkspaceForSession } from "./project.js";

export const sessionRouter = Router();

const sessionManager = getSessionManager();

const WORKSPACE_BASE = "/tmp";

function ensureWorkspaceDir(sessionId: string): string {
  const timestamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
  const dirPath = join(WORKSPACE_BASE, `workspace-${timestamp}`);
  if (!existsSync(dirPath)) {
    mkdirSync(dirPath, { recursive: true });
  }
  return dirPath;
}

sessionRouter.get("/", (_req, res) => {
  res.json(sessionManager.listWorkspaces());
});

sessionRouter.post("/", (req, res) => {
  const { name, projectPath, model } = req.body;
  const id = sessionManager.generateId();
  const effectivePath = projectPath || ensureWorkspaceDir(id);
  sessionManager.saveSession(
    id,
    name || `会话 ${sessionManager.listSessions().length + 1}`,
    [],
    effectivePath,
    model || "unknown",
  );
  setWorkspaceForSession(id, effectivePath, name || `workspace-${id.substring(0, 8)}`);
  const meta = sessionManager.getSessionMeta(id);
  res.json({ ...meta, projectPath: effectivePath });
});

sessionRouter.get("/:id", (req, res) => {
  const meta = sessionManager.getSessionMeta(req.params.id);
  if (!meta) return res.status(404).json({ error: "Session not found" });
  if (meta.projectPath) {
    const parts = meta.projectPath.split("/");
    setWorkspaceForSession(req.params.id, meta.projectPath, parts[parts.length - 1] || meta.name);
  }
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
  const targetId = req.params.id;
  const targetMeta = sessionManager.getSessionMeta(targetId);
  if (!targetMeta) {
    return res.status(404).json({ error: "会话不存在" });
  }
  sessionManager.deleteSession(targetId);
  agentService.clearSession(targetId);
  deleteWorkspaceForSession(targetId);

  const allSessions = sessionManager.listSessions();
  const duplicates = allSessions.filter(
    (s) => s.id !== targetId && s.projectPath === targetMeta.projectPath
  );
  for (const dup of duplicates) {
    sessionManager.deleteSession(dup.id);
    agentService.clearSession(dup.id);
    deleteWorkspaceForSession(dup.id);
  }

  res.json({ status: "deleted", count: 1 + duplicates.length });
});
