// 墨坊家族端点：独立于可选 AUTH_TOKEN，只接受本产品 token 文件中的 Bearer 令牌。
import express, { type Express, type Request, Response, Router } from "express";
import { bearerOf, envelope, FAMILY_API, tokenEquals } from "@mofamily/kernel";
import { FAMILY_PRODUCT_ID } from "./family.js";
import { mountFamilyRefine } from "./family-refine.js";
import { mountFamilyChat } from "./family-chat.js";
import { mountFamilySessions } from "./family-sessions.js";

export function createFamilyRouter(getToken: () => string | undefined): Router {
  const router = express.Router();

  router.use((req, res, next) => {
    if (req.headers.origin) {
      res.status(403).json({ error: "家族端点拒绝浏览器跨源请求" });
      return;
    }
    next();
  });

  // 路由挂载在 /family 之下，这里用内核声明的端点路径去掉挂载前缀——路径仍只在内核定义一次。
  const underFamily = (endpoint: string): string => endpoint.replace(/^\/family/, "");

  router.get(underFamily(FAMILY_API.mofang.health), (req: Request, res: Response) => {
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

  // 内容梳理（供墨渠等家族产品调用）：与 /health 同一套令牌校验，只用当前启用的模型，无工具、不写会话。
  const requireFamilyToken = (req: Request, res: Response, next: () => void): void => {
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
    next();
  };
  mountFamilyRefine(router, underFamily, requireFamilyToken);
  // 通用模型调用口（家族统一通道）：墨渠/墨库的模型步骤一律经墨坊，墨桥只负责把免费模型写入墨坊。
  mountFamilyChat(router, underFamily, requireFamilyToken);
  // 家族会话（2026-12-08 定案）：一个数据源=一个工作目录=一个会话，多次分析上下文延续；幂等创建。
  mountFamilySessions(router, underFamily, requireFamilyToken);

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
