import { Router } from "express";

export const projectRouter = Router();

projectRouter.get("/info", (_req, res) => {
  res.json({
    rootPath: process.cwd(),
    name: "current-project",
    type: "node",
  });
});

projectRouter.get("/files", (_req, res) => {
  res.json([]);
});

projectRouter.get("/file", (req, res) => {
  const { path } = req.query;
  if (!path) return res.status(400).json({ error: "path is required" });
  res.json({ path, content: "" });
});
