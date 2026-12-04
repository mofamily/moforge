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

/**
 * #232 审核修正：确保 RAG 服务实例就绪。
 * initialize() 内部按工作区分桶，重复调用是幂等的（同一工作区直接复用已有实例），
 * 且它会读取**最新**的语义检索配置 —— 顺带解决「改了 Embedding 配置必须重启才生效」。
 * 失败不在此处抛：真正的失败原因由 getRagStatus().reason 呈现给用户。
 */
async function ensureRagReady(): Promise<void> {
  try {
    await agentService.initialize();
  } catch (err) {
    logger.warn("rag", "RAG 初始化未成功（状态接口仍会返回具体原因）", err instanceof Error ? err.message : String(err));
  }
}

ragRouter.get("/status", async (_req, res) => {
  try {
    // #232 审核修正（冷启动死路）：RagService 只在 agentService.initialize() 内部创建，
    // 而 initialize 只由「发一轮对话」触发 —— 冷启动后即使 Embedding 配置完全正确，
    // hasRagService 仍是 false，前端据此**禁用**索引按钮，用户永远点不动。
    // 这里先确保 RAG 就绪（initialize 会读最新配置并按需建实例），再取状态。
    await ensureRagReady();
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
  // #230：状态门禁前置。「语义检索未启用 / Embedding 未配好」是**用户配置状态**，不是系统故障：
  // 旧实现让它一路抛到 catch 并打 [ERROR] 日志，用户以为应用崩了，且没有任何可操作下一步。
  // 现在返回 409 + 明确原因 + 去哪个设置页，日志降级为 warn。
  // #232 审核修正：先确保实例就绪（冷启动时配置正确也能建起来），再判门禁。
  await ensureRagReady();
  const status = agentService.getRagStatus();
  if (!status.hasRagService) {
    const reason = status.reason || "语义检索未启用，或 Embedding 未配置完整（model / baseURL / API Key）";
    logger.warn("rag", "跳过索引：RAG 尚未就绪", reason);
    return res.status(409).json({
      error: `RAG 尚未就绪：${reason}`,
      action: "请到「设置 → 语义检索」启用语义召回并配置 Embedding（填写模型、API 地址与密钥），保存后重新打开本面板。",
      status,
    });
  }
  try {
    const stats = await agentService.indexCodebase(incremental);
    res.json({ ok: true, incremental, stats });
  } catch (err) {
    logger.error("rag", "索引代码库失败", err instanceof Error ? err.message : String(err));
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
});
