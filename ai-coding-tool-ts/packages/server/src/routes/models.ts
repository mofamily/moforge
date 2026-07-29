/**
 * 模型路由 (/api/models) — 暴露 Agent Core 内置支持的 LLM 供应商列表。
 *
 * 仅做只读转发，数据来自 @ai-tool/core 的 listProviders()。
 */

import { Router, Request, Response } from "express";
import { listProviders } from "@ai-tool/core";

const router: Router = Router();

/**
 * GET / — 列出所有内置支持的 LLM 供应商。
 *
 * @param _req 请求对象（未使用）
 * @param res 响应对象，返回 { providers }
 */
router.get("/", (_req: Request, res: Response) => {
  const providers = listProviders();
  res.json({ providers });
});

export default router;
