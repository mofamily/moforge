import { Router } from "express";
import { mkdirSync, readdirSync, statSync, existsSync, readFileSync, writeFileSync } from "fs";
import { join, basename, dirname } from "path";
import { getSessionManager } from "@ai-tool/core";

/**
 * 项目文件浏览器相关的 REST 路由处理器集合。
 *
 * 提供项目初始化、文件树/目录浏览、文件读取与写入能力。
 * 真正的工作区根路径来自 Session 侧登记的 workspaceMap（按 sessionId 索引）。
 */
export const projectRouter: Router = Router();

/** 文件树遍历时应跳过的目录名（依赖/构建产物/版本控制等）。 */
const SKIP_DIRS = new Set(["node_modules", "dist", "build", "target", ".git", ".next", ".turbo", "__pycache__", ".cache", "coverage", "tmp"]);
/** 文件树最大递归深度，防止大仓库展开过深。 */
const MAX_DEPTH = 3;

/**
 * 递归构建目录的文件树结构。
 *
 * 跳过隐藏目录与 SKIP_DIRS；受限目录访问失败时降级为空节点，不中断整体遍历。
 *
 * @param dir 当前目录绝对路径
 * @param basePath 工作区根路径（用于计算相对路径）
 * @param depth 当前递归深度，达 MAX_DEPTH 即停止
 * @returns 文件树节点数组（含子目录 children）
 */
function buildFileTree(dir: string, basePath: string, depth: number = 0): any[] {
  if (depth >= MAX_DEPTH) return [];
  const entries = readdirSync(dir, { withFileTypes: true });
  return entries
    .filter((e) => !e.name.startsWith(".") && !SKIP_DIRS.has(e.name))
    .map((e) => {
      const fullPath = join(dir, e.name);
      const relativePath = fullPath.replace(basePath + "/", "");
      if (e.isDirectory()) {
        try {
          const children = buildFileTree(fullPath, basePath, depth + 1);
          return {
            path: relativePath,
            name: e.name,
            type: "directory",
            children,
            expanded: depth < 1 && children.length < 20,
          };
        } catch {
          return { path: relativePath, name: e.name, type: "directory", children: [], expanded: false };
        }
      }
      return { path: relativePath, name: e.name, type: "file" };
    });
}

/** 单个工作区的登记信息。 */
interface WorkspaceEntry {
  rootPath: string;
  name: string;
  type: string;
}

/**
 * 工作区映射表：sessionId -> 工作区根路径等元信息。
 * 由 Session 路由创建/删除时维护，是项目文件操作查找根路径的依据。
 */
const workspaceMap = new Map<string, WorkspaceEntry>();
const sessionManager = getSessionManager();

/**
 * 登记某会话对应的工作区根路径。
 *
 * @param sessionId 会话 ID
 * @param rootPath 工作区根目录绝对路径
 * @param name 工作区显示名
 * @param type 工作区类型，默认 "default"
 */
export function setWorkspaceForSession(sessionId: string, rootPath: string, name: string, type: string = "default") {
  workspaceMap.set(sessionId, { rootPath, name, type });
}

/** 删除某会话的工作区登记。 */
export function deleteWorkspaceForSession(sessionId: string) {
  workspaceMap.delete(sessionId);
}

/** 取得会话的工作区；未登记时返回空占位对象。 */
function getWorkspace(sessionId: string): WorkspaceEntry {
  return workspaceMap.get(sessionId) || { rootPath: "", name: "", type: "unknown" };
}

/** GET /info?workspaceId= — 返回工作区根路径/名称/类型。 */
projectRouter.get("/info", (req, res) => {
  const sessionId = req.query.workspaceId as string;
  const ws = getWorkspace(sessionId);
  res.json(ws.rootPath ? ws : { rootPath: "", name: "", type: "unknown" });
});

/** POST /init — 初始化项目目录：确保路径存在、登记工作区并返回文件树。 */
projectRouter.post("/init", (req, res) => {
  const { path, workspaceId } = req.body || {};
  if (!path) return res.status(400).json({ error: "path is required" });
  try {
    if (!existsSync(path)) {
      mkdirSync(path, { recursive: true });
    }
    const entry: WorkspaceEntry = {
      rootPath: path,
      name: basename(path),
      type: "default",
    };
    if (workspaceId) {
      workspaceMap.set(workspaceId, entry);
      const meta = sessionManager.getSessionMeta(workspaceId);
      if (meta) {
        const messages = sessionManager.loadSession(workspaceId);
        sessionManager.saveSession(
          workspaceId,
          meta.name,
          messages,
          path,
          meta.model,
        );
      }
    }
    const files = buildFileTree(path, path);
    res.json({ ...entry, files });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

/** GET /files?workspaceId= — 返回工作区当前文件树（失败安全：返回空数组）。 */
projectRouter.get("/files", (req, res) => {
  const sessionId = req.query.workspaceId as string;
  const ws = getWorkspace(sessionId);
  const rootPath = ws.rootPath;
  if (!rootPath || !existsSync(rootPath)) return res.json([]);
  try {
    const files = buildFileTree(rootPath, rootPath);
    res.json(files);
  } catch {
    res.json([]);
  }
});

/** GET /file?path=&workspaceId= — 读取工作区内某文件的文本内容。 */
projectRouter.get("/file", (req, res) => {
  const { path: filePath, workspaceId } = req.query;
  if (!filePath) return res.status(400).json({ error: "path is required" });
  const ws = getWorkspace(workspaceId as string);
  const basePath = ws.rootPath;
  if (!basePath) return res.json({ path: filePath, content: "" });
  const fullPath = join(basePath, filePath as string);
  try {
    const content = readFileSync(fullPath, "utf-8");
    res.json({ path: filePath, content });
  } catch {
    res.json({ path: filePath, content: "" });
  }
});

/** PUT /file — 写入（含创建父目录）工作区内某文件内容。 */
projectRouter.put("/file", (req, res) => {
  const { path: filePath, content, workspaceId } = req.body || {};
  if (!filePath || content === undefined) return res.status(400).json({ error: "path and content are required" });
  const ws = getWorkspace(workspaceId as string);
  const basePath = ws.rootPath || "/";
  const fullPath = join(basePath, filePath as string);
  try {
    const dir = dirname(fullPath);
    if (!existsSync(dir)) {
      mkdirSync(dir, { recursive: true });
    }
    writeFileSync(fullPath, content, "utf-8");
    res.json({ path: filePath, saved: true });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

/** GET /dirs?path= — 浏览目录（仅目录），返回子目录列表、父目录与当前路径。 */
projectRouter.get("/dirs", (req, res) => {
  const dirPath = (req.query.path as string) || "/";
  try {
    const entries = readdirSync(dirPath, { withFileTypes: true });
    const dirs = entries
      .filter((e) => e.isDirectory() && !e.name.startsWith("."))
      .map((e) => ({
        name: e.name,
        path: join(dirPath, e.name),
      }));
    const parent = dirPath === "/" ? null : dirname(dirPath);
    res.json({ dirs, parent, current: dirPath });
  } catch {
    res.json({ dirs: [], parent: null, current: dirPath });
  }
});
