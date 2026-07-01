import { Router } from "express";
import { mkdirSync, readdirSync, statSync, existsSync, readFileSync } from "fs";
import { join, basename } from "path";

export const projectRouter = Router();

function buildFileTree(dir: string, basePath: string): any[] {
  const entries = readdirSync(dir, { withFileTypes: true });
  return entries
    .filter((e) => !e.name.startsWith(".") && e.name !== "node_modules")
    .map((e) => {
      const fullPath = join(dir, e.name);
      const relativePath = fullPath.replace(basePath + "/", "");
      if (e.isDirectory()) {
        try {
          const children = buildFileTree(fullPath, basePath);
          return {
            path: relativePath,
            name: e.name,
            type: "directory",
            children,
            expanded: children.length < 10,
          };
        } catch {
          return { path: relativePath, name: e.name, type: "directory", children: [], expanded: false };
        }
      }
      return { path: relativePath, name: e.name, type: "file" };
    });
}

let currentProject = {
  rootPath: "",
  name: "",
  type: "unknown" as string,
};

projectRouter.get("/info", (_req, res) => {
  res.json(currentProject.rootPath ? currentProject : {
    rootPath: "",
    name: "",
    type: "unknown",
  });
});

projectRouter.post("/init", (req, res) => {
  const { path } = req.body || {};
  if (!path) return res.status(400).json({ error: "path is required" });
  try {
    if (!existsSync(path)) {
      mkdirSync(path, { recursive: true });
    }
    currentProject = {
      rootPath: path,
      name: basename(path),
      type: "default",
    };
    const files = buildFileTree(path, path);
    res.json({ ...currentProject, files });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

projectRouter.get("/files", (req, res) => {
  const queryPath = (req.query.path as string) || currentProject.rootPath;
  if (!queryPath || !existsSync(queryPath)) return res.json([]);
  try {
    const files = buildFileTree(queryPath, queryPath);
    res.json(files);
  } catch {
    res.json([]);
  }
});

projectRouter.get("/file", (req, res) => {
  const { path: filePath, projectPath } = req.query;
  if (!filePath) return res.status(400).json({ error: "path is required" });
  const basePath = (projectPath as string) || currentProject.rootPath || "/";
  const fullPath = join(basePath, filePath as string);
  try {
    const content = readFileSync(fullPath, "utf-8");
    res.json({ path: filePath, content });
  } catch {
    res.json({ path: filePath, content: "" });
  }
});
