/**
 * Session。
 *
 * 导出符号：sessionRouter。
 */
import { Router } from "express";
import { mkdirSync, existsSync } from "fs";
import { isAbsolute } from "path";
import { agentService } from "../services/agent-service.js";
import { getSessionManager } from "@moforge/core";
import { setWorkspaceForSession, deleteWorkspaceForSession } from "./project.js";
import { logger } from "../logger.js";

/**
 * 工作区（会话）相关的 REST 路由处理器集合。
 *
 * 会话 = 一个独立的 Agent 对话上下文，绑定一个项目目录（projectPath）。
 * 工作空间策略（用户明确「选中的目录即 agent 工作空间」）：不再自动生成任务隔离子目录，
 * 直接使用用户选中的 projectPath 作为 agent cwd 与文件树根；workspaceDir 字段保留为空，
 * 运行时由 guardedRun / project.ts 回退 projectPath。
 */
export const sessionRouter: Router = Router();

const sessionManager = getSessionManager();

/** GET / — 列出所有工作区（会话）元信息。 */
sessionRouter.get("/", (_req, res) => {
  res.json(sessionManager.listWorkspaces());
});

/**
 * #288：列出全部会话（不再按 project_path 去重）。
 * 一个工作区对应多个会话是正常形态；工作区去重仅用于 /workspaces 的「打开目录」入口，
 * 侧边栏会话列表必须能逐条看到并切换到同目录下的历史会话。
 */
sessionRouter.get("/all", (_req, res) => {
  res.json(sessionManager.listSessions());
});

/**
 * #289：工作空间级受信任目录。按 projectPath（不是 sessionId）隔离，
 * 同一工作空间下多个会话共享；只影响路径边界，不绕过凭据/危险命令/工具权限门。
 */
sessionRouter.get("/trusted-dirs", (req, res) => {
  const workspacePath = String(req.query.path || "").trim();
  if (!workspacePath) return res.status(400).json({ error: "path is required" });
  if (!isAbsolute(workspacePath)) return res.status(400).json({ error: "path must be absolute" });
  res.json(sessionManager.getWorkspaceTrustedDirs(workspacePath));
});

sessionRouter.put("/trusted-dirs", (req, res) => {
  const body = (req.body || {}) as { path?: unknown; dirs?: unknown };
  const workspacePath = String(body.path || "").trim();
  if (!workspacePath) return res.status(400).json({ error: "path is required" });
  if (!isAbsolute(workspacePath)) return res.status(400).json({ error: "path must be absolute" });
  const clean = sessionManager.setWorkspaceTrustedDirs(workspacePath, body.dirs);
  logger.info("session", `更新工作空间受信任目录 ${workspacePath}（${clean.length} 条）`);
  res.json(clean);
});

/** POST / — 新建会话：生成 ID、绑定项目路径、生成任务子目录、登记工作区映射并回显元信息。 */
sessionRouter.post("/", (req, res) => {
  const { name, projectPath, model, workspaceDir } = req.body;
  const id = sessionManager.generateId();
  // 允许空 projectPath：未选择目录的会话（首页直接发问时由前端 auto-workspace 自动建 dated 工作空间）。
  // 不再回退 /workspace 伪路径，避免把不存在的容器目录绑定到会话导致文件读取全空。
  const effectivePath = projectPath && String(projectPath).trim() ? String(projectPath).trim() : "";
  // 工作空间策略：直接使用用户选中的目录作为工作空间，不再自动生成 task-<时间> 子目录
  // （与 guardedRun / project.ts 一致：选中目录即 agent cwd）。未显式传入 workspaceDir 时留空，
  // 运行时由 guardedRun 回退 projectPath。
  const effectiveWsDir = (workspaceDir && String(workspaceDir).trim())
    ? String(workspaceDir).trim()
    : "";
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
  // #60:关键操作日志——新建会话
  logger.info("session", `创建会话 ${id}（${name || "未命名"}，目录=${effectivePath || "未绑定"}）`);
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
    logger.info("session", `按目录打开：复用已有会话 ${existing.id}（${projectPath}）`);
    return res.json({ ...existing, reused: true });
  }

  const id = sessionManager.generateId();
  const parts = projectPath.replace(/\\/g, "/").split("/").filter(Boolean);
  const wsName = name || parts[parts.length - 1] || `会话 ${sessionManager.listSessions().length + 1}`;
  // 工作空间策略：选中目录即工作空间，不再生成/创建 task-<时间> 子目录。
  // projectPath 已在上方 ensure 存在（line 84-86）；workspaceDir 留空，运行时回退 projectPath。
  sessionManager.saveSession(id, wsName, [], projectPath, model || "unknown", "");
  setWorkspaceForSession(id, projectPath, wsName);
  logger.info("session", `按目录打开：新建会话 ${id}（${projectPath}）`);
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
  logger.info("session", `更新会话 ${req.params.id} 元信息（name=${req.body.name ?? meta.name}）`);
  res.json(sessionManager.getSessionMeta(req.params.id));
});

/**
 * GET /:id/delete-preview — 删除前预览（#191）。
 *
 * 返回将被清理的数据量、预计耗时与「不可恢复」标记，供前端在确认弹窗里如实告知用户。
 */
sessionRouter.get("/:id/delete-preview", (req, res) => {
  const id = req.params.id;
  const meta = sessionManager.getSessionMeta(id);
  if (!meta) {
    return res.status(404).json({ error: "会话不存在" });
  }
  const stats = sessionManager.getSessionDataStats(id);
  const totalRows = Object.values(stats).reduce((n, v) => n + v, 0);
  // 粗略估算：每 500 行约 10ms，下限 30ms（仅用于告知用户「大概多久」）
  const estimatedMs = Math.max(30, Math.ceil(totalRows / 500) * 10);
  res.json({
    sessionId: id,
    name: meta.name,
    projectPath: meta.projectPath,
    stats,
    totalRows,
    estimatedMs,
    irreversible: true,
  });
});
/**
 * DELETE /:id — 删除会话。
 *
 * #191：**只删目标会话**。此前会把「同一 projectPath 的其他会话」一并删除（注释称其为重复会话），
 * 但同目录多会话是合法状态 —— 用户建了两个会话、删其中一个会把另一个也删掉，属于误删数据。
 * 全量数据清理（运行时状态 + DB 各表 + 向量集合）统一由 `agentService.deleteSessionData` 负责。
 */
sessionRouter.delete("/:id", async (req, res) => {
  const targetId = req.params.id;
  const targetMeta = sessionManager.getSessionMeta(targetId);
  if (!targetMeta) {
    return res.status(404).json({ error: "会话不存在" });
  }
  try {
    await agentService.deleteSessionData(targetId);
    deleteWorkspaceForSession(targetId);
    logger.info("session", `删除会话 ${targetId}（${targetMeta.name}，目录=${targetMeta.projectPath || "-"}）`);
    res.json({ status: "deleted", count: 1 });
  } catch (err: any) {
    logger.error("session", `删除会话 ${targetId} 失败`, err);
    res.status(500).json({ error: err?.message || String(err) });
  }
});
