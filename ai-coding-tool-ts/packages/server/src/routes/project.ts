import { Router, Request, Response } from "express";
import { readdir, stat, readFile } from "fs/promises";
import { join, resolve } from "path";

const router = Router();

const WORKSPACE_PATH = process.cwd();

async function listDir(dirPath: string, depth: number): Promise<unknown[]> {
  if (depth > 3) return [];
  const entries: unknown[] = [];
  try {
    const items = await readdir(dirPath, { withFileTypes: true });
    for (const item of items) {
      if (item.name.startsWith(".") || item.name === "node_modules" || item.name === "target" || item.name === "dist") {
        continue;
      }
      const fullPath = join(dirPath, item.name);
      if (item.isDirectory()) {
        entries.push({
          name: item.name,
          type: "directory",
          children: await listDir(fullPath, depth + 1),
        });
      } else {
        entries.push({
          name: item.name,
          type: "file",
          path: fullPath.replace(WORKSPACE_PATH, ""),
        });
      }
    }
  } catch {
    // Skip inaccessible directories
  }
  return entries;
}

router.get("/info", async (_req: Request, res: Response) => {
  try {
    const packageJsonPath = join(WORKSPACE_PATH, "package.json");
    let name = WORKSPACE_PATH.split("/").pop() || "unknown";
    try {
      const pkg = JSON.parse(await readFile(packageJsonPath, "utf-8"));
      name = pkg.name || name;
    } catch {}

    res.json({
      project: {
        name,
        rootPath: WORKSPACE_PATH,
      },
    });
  } catch (error: unknown) {
    const errMsg = error instanceof Error ? error.message : String(error);
    res.status(500).json({ error: errMsg });
  }
});

router.get("/files", async (req: Request, res: Response) => {
  const dirPath = req.query.path
    ? resolve(WORKSPACE_PATH, req.query.path as string)
    : WORKSPACE_PATH;

  if (!dirPath.startsWith(WORKSPACE_PATH)) {
    res.status(403).json({ error: "访问路径超出工作空间范围" });
    return;
  }

  try {
    const tree = await listDir(dirPath, 0);
    res.json({ tree, root: dirPath.replace(WORKSPACE_PATH, "") });
  } catch (error: unknown) {
    const errMsg = error instanceof Error ? error.message : String(error);
    res.status(500).json({ error: errMsg });
  }
});

router.get("/file", async (req: Request, res: Response) => {
  const filePath = req.query.path as string;
  if (!filePath) {
    res.status(400).json({ error: "缺少 path 参数" });
    return;
  }

  const fullPath = resolve(WORKSPACE_PATH, filePath);
  if (!fullPath.startsWith(WORKSPACE_PATH)) {
    res.status(403).json({ error: "访问路径超出工作空间范围" });
    return;
  }

  try {
    const content = await readFile(fullPath, "utf-8");
    const stats = await stat(fullPath);
    const lines = content.split("\n").length;
    res.json({
      path: filePath,
      content,
      size: stats.size,
      lines,
    });
  } catch (error: unknown) {
    const errMsg = error instanceof Error ? error.message : String(error);
    res.status(500).json({ error: errMsg });
  }
});

export default router;
