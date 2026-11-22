/**
 * Memory。
 *
 * 导出符号：memoryRouter。
 */
import { Router } from "express";
import { agentService } from "../services/agent-service.js";
import { buildMemoryOverview } from "../services/memory-overview.js";
import { loadBehavior, setBehavior, installMemoryBehaviorGates } from "../services/memory-behavior.js";

/**
 * 记忆相关路由（问题6/§4.6 持久记忆 — user_profile 列表/导出/导入/清空）。
 *
 * 数据存储在 core RagService 的 user_profile 向量集合中，
 * 由 AgentLoop 在规划推理/中断反馈时自动沉淀，跨会话共享。
 */
export const memoryRouter: Router = Router();

/** GET /profile — 列出全部用户画像条目（记忆面板展示）。
 *  以结构化 SQLite（user_profile 表）为真相源，始终可读；
 *  同时合并向量集合中已存在、但结构化表尚未覆盖的历史条目（平滑迁移）。 */
memoryRouter.get("/profile", async (_req, res) => {
  try {
    const structured = agentService.listUserProfileEntries();
    const ragService = (agentService as any).ragService;
    let vector: Array<{ kind: string; text: string; sessionId?: string; timestamp?: number }> = [];
    if (ragService && typeof ragService.listUserProfile === "function") {
      try {
        vector = await ragService.listUserProfile();
      } catch {
        /* 向量不可用时不阻断，结构化表已兜底 */
      }
    }
    const seen = new Set<string>();
    const merged: Array<{ kind: string; text: string; sessionId?: string; timestamp?: number }> = [];
    for (const e of structured) {
      const key = `${e.kind}::${e.text}`;
      if (seen.has(key)) continue;
      seen.add(key);
      merged.push({
        kind: e.kind,
        text: e.text,
        sessionId: e.sessionId,
        timestamp: new Date(e.lastSeenAt).getTime() || new Date(e.createdAt).getTime(),
      });
    }
    for (const v of vector) {
      const key = `${v.kind}::${v.text}`;
      if (seen.has(key)) continue;
      seen.add(key);
      merged.push(v);
    }
    // #219：一次请求返回「明细 + 概览」。概览是实时聚合视图，不新增存储；
    // 保持 entries 字段不变，旧调用方（导出/清空等）完全兼容。
    const overview = await buildMemoryOverview(merged).catch(() => null);
    res.json({ entries: merged, ...(overview || {}) });
  } catch (err: any) {
    res.status(500).json({ error: err?.message || "list profile failed" });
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

/** DELETE /profile — 清空全部用户画像（记忆重置）。结构化 + 向量一并清空。 */
memoryRouter.delete("/profile", async (_req, res) => {
  try {
    agentService.clearUserProfileEntries();
    res.json({ success: true });
  } catch (err: any) {
    res.status(500).json({ error: err?.message || "clear profile failed" });
  }
});

/** GET /behavior — 读取记忆行为开关；同时兜底安装 core 门禁（RAG 未初始化时也生效）。 */
memoryRouter.get("/behavior", async (_req, res) => {
  try {
    await installMemoryBehaviorGates(null);
    res.json(await loadBehavior());
  } catch (err: any) {
    res.status(500).json({ error: err?.message || "load behavior failed" });
  }
});

/** PUT /behavior — 即时生效并落盘；无需重启服务、无需重建 core dist。 */
memoryRouter.put("/behavior", async (req, res) => {
  const enabled = req.body?.enabled;
  if (typeof enabled !== "boolean") {
    return res.status(400).json({ error: "enabled must be boolean" });
  }
  try {
    await installMemoryBehaviorGates(null);
    res.json(await setBehavior(enabled));
  } catch (err: any) {
    res.status(500).json({ error: err?.message || "save behavior failed" });
  }
});
