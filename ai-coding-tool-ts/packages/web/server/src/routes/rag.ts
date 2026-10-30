/**
 * Rag。
 *
 * 导出符号：ragRouter。
 */
import { Router } from "express";
import { logger } from "../logger.js";
import { agentService } from "../services/agent-service.js";

/**
 * RAG / 语义检索状态与向量库可视化路由（#77 Phase3 / Phase5）。
 *
 * GET  /api/rag/status   — 返回 embedder 连通性 + RAG 状态（connected/degraded/error/unconfigured）
 * POST /api/rag/test     — 重新探测 embedder 连通性（设置页「测试连接」按钮调用）
 * （Phase5 将追加：/collections、/collections/:name/documents）
 */
export const ragRouter: Router = Router();

ragRouter.get("/status", async (_req, res) => {
  try {
    // #152：未探测过时先探测——重启后 embeddingStatus 为初始值（unconfigured），
    // 用户已开语义召回+配好厂商 Key 却显示「未配置」，误判为没配置。
    if (!(agentService as any).embeddingProbed) await agentService.probeEmbedder();
    const status = agentService.getRagStatus();
    res.json(status);
  } catch (err) {
    logger.error("rag", "查询 RAG 状态失败", err instanceof Error ? err.message : String(err));
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

ragRouter.post("/test", async (_req, res) => {
  try {
    // 重新探测 embedder 连通性，结果写入 agentService.embeddingStatus 并返回最新状态
    await agentService.probeEmbedder();
    res.json(agentService.getRagStatus());
  } catch (err) {
    logger.error("rag", "测试 embedder 连通性失败", err instanceof Error ? err.message : String(err));
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

// #77 Phase5：向量库可视化 —— 集合列表与文档列表
ragRouter.get("/collections", async (_req, res) => {
  try {
    const collections = await agentService.getRagCollections();
    res.json({ collections });
  } catch (err) {
    logger.error("rag", "查询向量集合失败", err instanceof Error ? err.message : String(err));
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

ragRouter.get("/collections/:name/documents", async (req, res) => {
  const name = req.params.name;
  const limit = Math.min(Number(req.query.limit) || 50, 500);
  try {
    const documents = await agentService.getRagDocuments(name, limit);
    res.json({ name, count: documents.length, documents });
  } catch (err) {
    logger.error("rag", "查询集合文档失败", err instanceof Error ? err.message : String(err));
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

// #77 Phase4：手动触发代码库索引（前端「重建/增量索引」按钮调用）
ragRouter.post("/index", async (req, res) => {
  const body = req.body || {};
  const incremental = body.full !== true; // 默认增量；full=true 表示重建
  try {
    const stats = await agentService.indexCodebase(incremental);
    res.json({ ok: true, incremental, stats });
  } catch (err) {
    logger.error("rag", "索引代码库失败", err instanceof Error ? err.message : String(err));
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
});
