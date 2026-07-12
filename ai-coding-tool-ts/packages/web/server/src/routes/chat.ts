import { Router } from "express";
import { agentService } from "../services/agent-service.js";
import { getSessionManager } from "@ai-tool/core";

export const chatRouter = Router();
const sessionManager = getSessionManager();

chatRouter.get("/messages", async (req, res) => {
  const sessionId = req.query.sessionId as string;
  if (!sessionId) return res.status(400).json({ error: "sessionId is required" });
  const messages = await agentService.getMessages(sessionId);
  res.json(messages);
});

chatRouter.get("/task-state", (req, res) => {
  const sessionId = req.query.sessionId as string;
  if (!sessionId) return res.status(400).json({ error: "sessionId is required" });
  const snapshot = sessionManager.getLatestTaskSnapshot(sessionId);
  res.json(snapshot);
});

chatRouter.post("/send", async (req, res) => {
  const { sessionId, message, config } = req.body;

  if (!sessionId || !message) {
    return res.status(400).json({ error: "sessionId and message are required" });
  }

  if (typeof message === "string" && message.trim() === "") {
    return res.status(400).json({ error: "message cannot be empty" });
  }

  if (Array.isArray(message) && message.length === 0) {
    return res.status(400).json({ error: "message cannot be empty" });
  }

  if (!config?.providerId) {
    return res.status(400).json({ error: "provider configuration is required" });
  }

  res.json({
    sessionId,
    status: "accepted",
    message: "Agent started, connect via WebSocket to receive events",
  });

  agentService.runAgent(sessionId, message, {
    providerId: config.providerId || "deepseek",
    apiKey: config.apiKey || "",
    model: config.model || "deepseek-chat",
    baseURL: config.baseURL || "https://api.deepseek.com/v1",
    maxTurns: config.maxTurns || 30,
    toolTimeout: config.toolTimeout || 120,
    projectPath: config.projectPath || "",
    execution: config.execution,
  }).catch((err) => {
    agentService.emit("agentEvent", sessionId, {
      type: "error",
      message: err instanceof Error ? err.message : String(err),
    });
  });
});

chatRouter.post("/cancel", (req, res) => {
  const { sessionId } = req.body;
  agentService.cancelAgent(sessionId);
  res.json({ sessionId, status: "cancelled" });
});
