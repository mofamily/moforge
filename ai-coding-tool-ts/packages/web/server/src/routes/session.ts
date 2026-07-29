import { Router } from "express";
import { mkdirSync, existsSync } from "fs";
import { join } from "path";
import { agentService } from "../services/agent-service.js";
import { getSessionManager } from "@ai-tool/core";
import { setWorkspaceForSession, deleteWorkspaceForSession } from "./project.js";

/**
 * 工作区（会话）相关的 REST 路由处理器集合。
 *
 * 会话 = 一个独立的 Agent 对话上下文，绑定一个项目目录（projectPath）。
 * 两层目录模型（v2.1）：层1 = projectPath（agent 绑定层）；层2 = workspaceDir
 * （任务隔离子目录 `YYYYMMDD-HHMMSS-<slug>/`，每次新建任务自动生成）。
 */
export const sessionRouter: Router = Router();

const sessionManager = getSessionManager();

/**
 * 生成任务隔离子目录（层2，§2.2/2.4）。
 *
 * 形如 `<projectPath>/task-YYYYMMDD-HHMMSS-<slug>/`，其中 slug 取 name 的短缩写或时间戳暂位。
 * 仅当新建会话且未显式传入 workspaceDir 时调用（懒生成）。旧会话 workspaceDir 空 → 回退 projectPath。
 *
 * @param projectPath 层1 项目工作根
 * @param slug 任务短标识（通常来自任务名/首条消息摘要）
 * @returns 层2 任务子目录绝对路径
 */
function genWorkspaceDir(projectPath: string, slug: string): string {
  const now = new Date();
  const date = now.toISOString().slice(0, 10).replace(/-/g, "");
  const time = now.toTimeString().slice(0, 8).replace(/:/g, "");
  const cleanSlug = (slug || "task")
    .toLowerCase()
    .replace(/[^a-z0-9一-龥]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 24) || "task";
  return join(projectPath, `task-${date}-${time}-${cleanSlug}`);
}

/** GET / — 列出所有工作区（会话）元信息。 */
sessionRouter.get("/", (_req, res) => {
  res.json(sessionManager.listWorkspaces());
});

/** POST / — 新建会话：生成 ID、绑定项目路径、生成任务子目录、登记工作区映射并回显元信息。 */
sessionRouter.post("/", (req, res) => {
  const { name, projectPath, model, workspaceDir } = req.body;
  const id = sessionManager.generateId();
  const effectivePath = projectPath || "/workspace";
  // 层2 任务子目录：优先用前端传入，否则按 项目根+时间+slug 懒生成（§2.4）。
  // "/workspace" 是容器占位路径（本机不存在），不在其下生成子目录，留空走 projectPath 回退。
  const effectiveWsDir = (workspaceDir && String(workspaceDir).trim())
    ? String(workspaceDir).trim()
    : (effectivePath !== "/workspace"
        ? genWorkspaceDir(effectivePath, name || `会话 ${sessionManager.listSessions().length + 1}`)
        : "");
  sessionManager.saveSession(
    id,
    name || `会话 ${sessionManager.listSessions().length + 1}`,
    [],
    effectivePath,
    model || "unknown",
    effectiveWsDir,
  );
  setWorkspaceForSession(id, effectivePath, name || `workspace-${id.substring(0, 8)}`);
  const meta = sessionManager.getSessionMeta(id);
  res.json({ ...meta, projectPath: effectivePath, workspaceDir: effectiveWsDir });
});

/**
 * POST /open — 按目录打开工作区（幂等），落地 "1 目录 : N 任务 / per_workspace" 决策。
 *
 * 与 project 的 POST /init 关键区别：**绝不改写既有会话的 project_path**，
 * 从根源上避免"选 A 工作区却显示 B 数据"的 bug。
 * - 该目录已有会话（按规范化路径匹配）→ 复用最近更新的会话（reused=true）；
 * - 否则新建一个绑定该目录的会话（reused=false）。
 * 前端拿到会话后走 switchSession，即可正确切换消息/任务/文件树。
 */
sessionRouter.post("/open", (req, res) => {
  const { path: projectPath, name, model } = req.body || {};
  if (!projectPath) return res.status(400).json({ error: "path is required" });
  try {
    if (!existsSync(projectPath)) {
      mkdirSync(projectPath, { recursive: true });
    }
  } catch (err: any) {
    return res.status(500).json({ error: err.message });
  }

  const existing = sessionManager.findLatestSessionByPath(projectPath);
  if (existing) {
    setWorkspaceForSession(existing.id, existing.projectPath, existing.name);
    return res.json({ ...existing, reused: true });
  }

  const id = sessionManager.generateId();
  const parts = projectPath.replace(/\\/g, "/").split("/").filter(Boolean);
  const wsName = name || parts[parts.length - 1] || `会话 ${sessionManager.listSessions().length + 1}`;
  // 新建会话时同步生成层2 任务隔离子目录（§2.4）；复用分支（上方）不动旧会话的 workspaceDir
  const wsDir = genWorkspaceDir(projectPath, wsName);
  sessionManager.saveSession(id, wsName, [], projectPath, model || "unknown", wsDir);
  setWorkspaceForSession(id, projectPath, wsName);
  const meta = sessionManager.getSessionMeta(id);
  res.json({ ...meta, reused: false });
});

/** GET /:id — 获取会话元信息；若存在 projectPath 则同步刷新工作区映射。 */
sessionRouter.get("/:id", (req, res) => {
  const meta = sessionManager.getSessionMeta(req.params.id);
  if (!meta) return res.status(404).json({ error: "Session not found" });
  if (meta.projectPath) {
    const parts = meta.projectPath.split("/");
    setWorkspaceForSession(req.params.id, meta.projectPath, parts[parts.length - 1] || meta.name);
  }
  res.json(meta);
});

/** PUT /:id — 更新会话名称/项目路径/模型等元信息。 */
sessionRouter.put("/:id", (req, res) => {
  const meta = sessionManager.getSessionMeta(req.params.id);
  if (!meta) return res.status(404).json({ error: "Session not found" });
  const messages = sessionManager.loadSession(req.params.id);
  // F5: projectPath 变更时,层2 workspaceDir 失效(指向旧目录),重置为空让 guardedRun 回退新 projectPath 并懒重建子目录;
  // 若请求体显式携带 workspaceDir 则尊重前端意图。
  const projectChanged = !!req.body.projectPath && req.body.projectPath !== meta.projectPath;
  const explicitWs = req.body.workspaceDir !== undefined ? req.body.workspaceDir : undefined;
  const newWorkspaceDir = projectChanged && explicitWs === undefined ? '' : explicitWs;
  sessionManager.saveSession(
    req.params.id,
    req.body.name ?? meta.name,
    messages,
    req.body.projectPath ?? meta.projectPath,
    req.body.model ?? meta.model,
    newWorkspaceDir,
  );
  res.json(sessionManager.getSessionMeta(req.params.id));
});

/**
 * DELETE /:id — 删除会话。
 *
 * 同时清理 Agent 运行时状态与工作区映射；若有其他会话共享同一 projectPath，
 * 视为重复会话一并删除，避免遗留孤立的工作区/缓存。
 */
sessionRouter.delete("/:id", (req, res) => {
  const targetId = req.params.id;
  const targetMeta = sessionManager.getSessionMeta(targetId);
  if (!targetMeta) {
    return res.status(404).json({ error: "会话不存在" });
  }
  sessionManager.deleteSession(targetId);
  agentService.clearSession(targetId);
  deleteWorkspaceForSession(targetId);

  const allSessions = sessionManager.listSessions();
  // 同一 projectPath 可能对应多个会话（如临时工作区），需级联清理避免孤儿数据
  const duplicates = allSessions.filter(
    (s) => s.id !== targetId && s.projectPath === targetMeta.projectPath
  );
  for (const dup of duplicates) {
    sessionManager.deleteSession(dup.id);
    agentService.clearSession(dup.id);
    deleteWorkspaceForSession(dup.id);
  }

  res.json({ status: "deleted", count: 1 + duplicates.length });
});
