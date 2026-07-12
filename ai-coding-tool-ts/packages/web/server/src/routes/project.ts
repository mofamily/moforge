import { Router } from "express";
import { mkdirSync, readdirSync, statSync, existsSync, readFileSync, writeFileSync } from "fs";
import { join, basename, dirname } from "path";
import { getSessionManager } from "@ai-tool/core";

export const projectRouter = Router();

const SKIP_DIRS = new Set(["node_modules", "dist", "build", "target", ".git", ".next", ".turbo", "__pycache__", ".cache", "coverage", "tmp"]);
const MAX_DEPTH = 3;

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

interface WorkspaceEntry {
  rootPath: string;
  name: string;
  type: string;
}

const workspaceMap = new Map<string, WorkspaceEntry>();
const sessionManager = getSessionManager();

export function setWorkspaceForSession(sessionId: string, rootPath: string, name: string, type: string = "default") {
  workspaceMap.set(sessionId, { rootPath, name, type });
}

export function deleteWorkspaceForSession(sessionId: string) {
  workspaceMap.delete(sessionId);
}

function getWorkspace(sessionId: string): WorkspaceEntry {
  return workspaceMap.get(sessionId) || { rootPath: "", name: "", type: "unknown" };
}

projectRouter.get("/info", (req, res) => {
  const sessionId = req.query.workspaceId as string;
  const ws = getWorkspace(sessionId);
  res.json(ws.rootPath ? ws : { rootPath: "", name: "", type: "unknown" });
});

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
