// 墨坊家族端点：独立于可选 AUTH_TOKEN，只接受本产品 token 文件中的 Bearer 令牌。
import express, { type Express, type Request, Response, Router } from "express";
import { bearerOf, envelope, tokenEquals } from "@mofamily/kernel";
import { FAMILY_PRODUCT_ID } from "./family.js";

export function createFamilyRouter(getToken: () => string | undefined): Router {
  const router = express.Router();

  router.use((req, res, next) => {
    if (req.headers.origin) {
      res.status(403).json({ error: "家族端点拒绝浏览器跨源请求" });
      return;
    }
    next();
  });

  router.get("/health", (req: Request, res: Response) => {
    let expected: string | undefined;
    try {
      expected = getToken()?.trim();
    } catch {
      res.status(503).json({ error: "家族令牌尚不可用" });
      return;
    }
    if (!expected || !tokenEquals(bearerOf(req.headers.authorization) ?? "", expected)) {
      res.status(401).json({ error: "未授权：缺少或无效的家族令牌" });
      return;
    }
    res.json(envelope({
      product: FAMILY_PRODUCT_ID,
      phase: "ready",
      status: "ok",
    }));
  });

  // 未实现的 /family/* 不应落入 SPA 兜底而伪装成 HTML 成功响应。
  router.use((_req: Request, res: Response) => {
    res.status(404).json({ error: "未知家族端点" });
  });
  return router;
}

/** 在全局 AUTH_TOKEN 中间件之前挂载；两套令牌互不替代。 */
export function mountFamilyRoutes(app: Express, getToken: () => string | undefined): void {
  app.use("/family", createFamilyRouter(getToken));
}
