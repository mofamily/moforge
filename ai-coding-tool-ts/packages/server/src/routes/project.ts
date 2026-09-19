/**
 * 项目路由 (/api/project) — 浏览工作空间目录树与读取文件内容。
 *
 * 所有路径访问都以 WORKSPACE_PATH 为根做边界校验，防止目录穿越越权读取。
 */

import { Router, Request, Response } from "express";
import { readdir, stat, readFile } from "fs/promises";
import { join, resolve, relative, sep } from "path";

const router: Router = Router();

// 工作空间根目录：固定为后端启动时的进程工作目录，作为所有文件访问的安全边界
const WORKSPACE_PATH = process.cwd();

/**
 * 将绝对路径转为相对工作空间根的 POSIX 相对路径（去盘符、去前导分隔符、反斜杠→/）。
 * 例如 C:\ws\src\a.ts → "src/a.ts"，供前端 /files?path= 逐层拉取与路径匹配。
 */
function toRel(absPath: string): string {
  return relative(WORKSPACE_PATH, absPath).split(sep).join("/");
}

/**
 * 仅列举目录的**直接子项**（非递归），用于前端懒加载：
 * 点开目录时再请求 /files?path=<相对路径> 拉取下级，避免一次性递归整棵大树拖垮响应。
 *
 * 目录节点不预载 children（children: []、loaded: false），由前端在展开时按需拉取。
 *
 * @param dirPath 待列举的目录绝对路径
 * @returns 直接子项数组（文件 + 目录）
 */
async function listDir(dirPath: string): Promise<unknown[]> {
  const entries: unknown[] = [];
  try {
    const items = await readdir(dirPath, { withFileTypes: true });
    for (const item of items) {
      // 跳过隐藏目录与依赖/构建目录，减小树体积并规避无关文件
      if (item.name.startsWith(".") || item.name === "node_modules" || item.name === "target" || item.name === "dist") {
        continue;
      }
      const fullPath = join(dirPath, item.name);
      if (item.isDirectory()) {
        entries.push({
          name: item.name,
          type: "directory",
          // POSIX 相对路径（去盘符、统一 /），前端按此 path 逐层请求 /files?path=
          path: toRel(fullPath),
          // 不预载子级：前端懒加载（点开才拉）。loaded=false 标记尚未拉取。
          children: [],
          loaded: false,
          expanded: false,
        });
      } else {
        entries.push({
          name: item.name,
          type: "file",
          path: toRel(fullPath),
        });
      }
    }
  } catch {
    // Skip inaccessible directories
  }
  return entries;
}

/**
 * GET /info — 返回项目元信息（名称与根路径）。
 *
 * 名称优先取自 package.json，缺失时回退到目录名。
 *
 * @param _req 请求对象（未使用）
 * @param res 响应对象，返回 { project: { name, rootPath } } 或 500
 */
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

/**
 * GET /files — 列举指定目录的树结构。
 *
 * 支持 query.path 指定相对子目录；拼接后强制校验仍在 WORKSPACE_PATH 内，
 * 越界返回 403，防御目录穿越攻击。
 *
 * @param req 请求对象，可选 query.path 为相对目录
 * @param res 响应对象，返回 { tree, root } 或错误
 */
router.get("/files", async (req: Request, res: Response) => {
  const dirPath = req.query.path
    ? resolve(WORKSPACE_PATH, req.query.path as string)
    : WORKSPACE_PATH;

  // 边界校验：确保解析后的绝对路径仍以工作空间根为前缀
  if (!dirPath.startsWith(WORKSPACE_PATH)) {
    res.status(403).json({ error: "访问路径超出工作空间范围" });
    return;
  }

  try {
    const tree = await listDir(dirPath);
    res.json({ tree, root: toRel(dirPath) });
  } catch (error: unknown) {
    const errMsg = error instanceof Error ? error.message : String(error);
    res.status(500).json({ error: errMsg });
  }
});

/**
 * GET /file — 读取单个文件内容及其元信息。
 *
 * 同样强制路径边界校验。返回内容、字节大小与行数，便于前端编辑器展示。
 *
 * @param req 请求对象，query.path 为相对文件路径（必填）
 * @param res 响应对象，返回 { path, content, size, lines } 或错误
 */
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
