import { Router } from "express";
import { agentService } from "../services/agent-service.js";

/**
 * 记忆相关路由（问题6/§4.6 持久记忆 — user_profile 列表/导出/导入/清空）。
 *
 * 数据存储在 core RagService 的 user_profile 向量集合中，
 * 由 AgentLoop 在规划推理/中断反馈时自动沉淀，跨会话共享。
 */
export const memoryRouter: Router = Router();

/** GET /profile — 列出全部用户画像条目（记忆面板展示） */
memoryRouter.get("/profile", async (_req, res) => {
  const ragService = (agentService as any).ragService;
  if (!ragService) return res.json({ entries: [] });
  try {
    const entries = await ragService.listUserProfile();
    res.json({ entries });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

/** GET /profile/export — 导出用户画像为 JSON（跨设备迁移） */
memoryRouter.get("/profile/export", async (_req, res) => {
  const ragService = (agentService as any).ragService;
  if (!ragService) return res.json([]);
  try {
    const json = await ragService.exportUserProfile();
    res.setHeader("Content-Type", "application/json");
    res.setHeader("Content-Disposition", "attachment; filename=user_profile.json");
    res.send(json);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

/** POST /profile/import — 导入用户画像 JSON（跨设备迁移） */
memoryRouter.post("/profile/import", async (req, res) => {
  const ragService = (agentService as any).ragService;
  if (!ragService) return res.status(503).json({ error: "RAG service not initialized" });
  try {
    const { json } = req.body;
    if (typeof json !== "string") return res.status(400).json({ error: "json field is required" });
    await ragService.importUserProfile(json);
    res.json({ success: true });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

/** DELETE /profile — 清空全部用户画像（记忆重置） */
memoryRouter.delete("/profile", async (_req, res) => {
  const ragService = (agentService as any).ragService;
  if (!ragService) return res.json({ success: true });
  try {
    await ragService.clearUserProfile();
    res.json({ success: true });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});
