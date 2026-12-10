/**
 * 数据目录设置/迁移 API（v3 §14 Phase 3）
 * 迁移的文件操作在 services/data-dir-migration.ts；本路由只做参数校验与生命周期调度。
 */
import { Router } from "express";
import path from "node:path";
import {
  MIGRATION_EXIT_CODE,
  abortMigration,
  clearMigrationResult,
  discoverLegacy,
  finishMigration,
  prepareMigration,
  prepareMigrationRestart,
  readMigrationResult,
  stageMigration,
} from "../services/data-dir-migration.js";

export const setupRouter: Router = Router();

setupRouter.get("/legacy", (_req, res) => {
  res.json({ dirs: discoverLegacy() });
});

setupRouter.get("/migrate/result", (_req, res) => {
  res.json({ result: readMigrationResult() });
});

setupRouter.post("/migrate/result/clear", (_req, res) => {
  clearMigrationResult();
  res.json({ ok: true });
});

/** 预检：只算文件数、校验路径，不动任何文件 */
setupRouter.post("/migrate/prepare", (req, res) => {
  try {
    const body = (req.body || {}) as { sourcePath?: unknown; root?: unknown; perUser?: unknown };
    const plan = prepareMigration({
      sourcePath: String(body.sourcePath || ""),
      root: String(body.root || ""),
      perUser: body.perUser !== false,
    });
    res.json({ plan });
  } catch (error) {
    res.status(400).json({ error: String(error instanceof Error ? error.message : error) });
  }
});

/**
 * 阶段 A：备份 + 复制 + 写配置 + 写 marker；随后退出让 launcher 做阶段 B（只校验、不删源）。
 * 注意：退出码 76 是"迁移待重启"，launcher 会先 prepareMigrationRestart() 再重启。
 */
setupRouter.post("/migrate/stage", (req, res) => {
  try {
    const body = (req.body || {}) as {
      sourcePath?: unknown;
      mode?: unknown;
      root?: unknown;
      perUser?: unknown;
    };
    const mode = body.mode;
    if (mode !== "home" && mode !== "install" && mode !== "custom") {
      return res.status(400).json({ error: "mode 必须是 home / install / custom" });
    }
    const root = String(body.root || "").trim();
    if (mode !== "home" && (!root || !path.isAbsolute(root))) {
      return res.status(400).json({ error: "目标根目录必须是绝对路径" });
    }
    const perUser = body.perUser !== false;
    const plan = prepareMigration({ sourcePath: String(body.sourcePath || ""), root, perUser });
    stageMigration(plan, {
      version: 1,
      mode,
      ...(root ? { root } : {}),
      perUser,
      createdAt: new Date().toISOString(),
    });
    res.json({ ok: true, needsRestart: true, plan });
    setTimeout(() => process.exit(MIGRATION_EXIT_CODE), 200);
  } catch (error) {
    res.status(400).json({ error: String(error instanceof Error ? error.message : error) });
  }
});

/** 阶段 B：进程外 launcher 在 server 退出后调用，只校验并标记“可清理”，不删源 */
setupRouter.post("/migrate/prepare-restart", (_req, res) => {
  try {
    res.json({ result: prepareMigrationRestart() });
  } catch (error) {
    res.status(500).json({ error: String(error) });
  }
});

/**
 * 阶段 C：新进程已用新数据目录启动后由前端/启动补偿调用。
 * 服务内部会再次校验当前 MOFORGE_DATA_DIR，绝不误删仍在使用的旧目录。
 */
setupRouter.post("/migrate/cleanup", (_req, res) => {
  try {
    res.json({ result: finishMigration() });
  } catch (error) {
    res.status(500).json({ error: String(error) });
  }
});

/** 回滚：恢复迁移前的 bootstrap、清 marker（阶段 B 之前源目录从未被删） */
setupRouter.post("/migrate/abort", (_req, res) => {
  try {
    res.json({ result: abortMigration() });
  } catch (error) {
    res.status(500).json({ error: String(error) });
  }
});

/** 供 launcher 的独立 CLI 调用（同一进程内直接执行） */
setupRouter.post("/migrate/finish", (_req, res) => {
  try {
    res.json({ result: finishMigration() });
  } catch (error) {
    res.status(500).json({ error: String(error) });
  }
});

