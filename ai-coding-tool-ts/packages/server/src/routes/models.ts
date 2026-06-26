import { Router, Request, Response } from "express";
import { listProviders } from "@ai-tool/core";

const router = Router();

router.get("/", (_req: Request, res: Response) => {
  const providers = listProviders();
  res.json({ providers });
});

export default router;
