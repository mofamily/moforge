import { Router } from "express";
import { mkdirSync, existsSync } from "fs";
import { agentService } from "../services/agent-service.js";
import { getSessionManager } from "@ai-tool/core";
import { setWorkspaceForSession, deleteWorkspaceForSession } from "./project.js";

/**
 * 工作区（会话）相关的 REST 路由处理器集合。
 *
 * 会话 = 一个独立的 Agent 对话上下文，绑定一个项目目录（projectPath）。
 * 创建会话时可指定 projectPath，未指定则默认使用 /workspace（与界面默认工作区一致，杜绝 agent 跑到 /tmp 临时目录）。
 */
export const sessionRouter: Router = Router();

const sessionManager = getSessionManager();

// 注：未指定 projectPath 时统一回退 /workspace（见下方 /create 路由），不再生成 /tmp 临时工作区。

/** GET / — 列出所有工作区（会话）元信息。 */
sessionRouter.get("/", (_req, res) => {
  res.json(sessionManager.listWorkspaces());
});

/** POST / — 新建会话：生成 ID、绑定项目路径、登记工作区映射并回显元信息。 */
sessionRouter.post("/", (req, res) => {
  const { name, projectPath, model } = req.body;
  const id = sessionManager.generateId();
  const effectivePath = projectPath || "/workspace";
  sessionManager.saveSession(
    id,
    name || `会话 ${sessionManager.listSessions().length + 1}`,
    [],
    effectivePath,
    model || "unknown",
  );
  setWorkspaceForSession(id, effectivePath, name || `workspace-${id.substring(0, 8)}`);
  const meta = sessionManager.getSessionMeta(id);
  res.json({ ...meta, projectPath: effectivePath });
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
  sessionManager.saveSession(id, wsName, [], projectPath, model || "unknown");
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
  sessionManager.saveSession(
    req.params.id,
    req.body.name ?? meta.name,
    messages,
    req.body.projectPath ?? meta.projectPath,
    req.body.model ?? meta.model,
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
