/**
 * 技能 API · #231/P07
 *
 * GET /api/skills          — 列出可用技能（全局 + 当前工作区项目级）
 * GET /api/skills/:id      — 取单个技能正文（供输入卡注入本轮对话）
 *
 * 只读；技能内容来自 core/src/skills/skill-registry.ts 的磁盘扫描，不落库。
 * 工作区路径按 workspaceId 从会话元数据解析，与 /api/project/* 同一口径。
 *
 * 注：core 的新导出需要重建 dist 才可见。这里用动态 import + 运行时能力探测，
 * 旧 dist 时返回空列表并提示「请重建 core」，而不是编译期报错或运行时 500。
 */
import { Router } from "express";
import { getSessionManager } from "@moforge/core";
import { logger } from "../logger.js";

export const skillsRouter: Router = Router();

const sessionManager = getSessionManager();

interface SkillModule {
  listSkills: (ws?: string) => Array<{
    id: string; name: string; description: string; content: string;
    source: "global" | "project" | "legacy"; filePath: string;
  }>;
  getSkill: (id: string, ws?: string) => {
    id: string; name: string; description: string; content: string;
    source: "global" | "project" | "legacy"; filePath: string;
  } | null;
  renderSkillPrompt: (skill: { id: string; name: string; content: string }) => string;
}

async function coreSkills(): Promise<SkillModule | null> {
  try {
    const core: any = await import("@moforge/core");
    if (typeof core.listSkills === "function" && typeof core.getSkill === "function") {
      return core as SkillModule;
    }
  } catch { /* dist 未重建或加载失败 */ }
  return null;
}

/**
 * #232 审核修正：形参名叫 workspaceId，但**实际收到的是 sessionId**
 * （前端传的是 useSessionStore().activeSessionId）。这里用 session → 工作区的映射，
 * 行为正确，但命名误导极易被后人「修正」成真的 workspaceId 而查不到工作区。
 * 改名并加注释说明真实语义。
 */
function workspaceOf(sessionId: unknown): string {
  const id = typeof sessionId === "string" ? sessionId.trim() : "";
  if (!id) return "";
  try {
    return String(sessionManager.getSessionMeta(id)?.projectPath || "").trim();
  } catch {
    return "";
  }
}

skillsRouter.get("/", async (req, res) => {
  try {
    const mod = await coreSkills();
    if (!mod) {
      return res.json({
        skills: [],
        workspacePath: "",
        hint: "core 尚未包含技能模块，请执行 pnpm --filter @moforge/core build 后重启服务。",
      });
    }
    const ws = workspaceOf(req.query.workspaceId);
    const skills = mod.listSkills(ws).map((s) => ({
      id: s.id,
      name: s.name,
      description: s.description,
      source: s.source,
    }));
    res.json({ skills, workspacePath: ws });
  } catch (err) {
    logger.error("skills", "列出技能失败", err instanceof Error ? err.message : String(err));
    res.status(500).json({ error: (err as Error)?.message || String(err) });
  }
});

skillsRouter.get("/:id", async (req, res) => {
  try {
    const mod = await coreSkills();
    if (!mod) return res.status(503).json({ error: "技能模块未就绪，请先重建 @moforge/core dist" });
    const ws = workspaceOf(req.query.workspaceId);
    const skill = mod.getSkill(String(req.params.id || ""), ws);
    if (!skill) return res.status(404).json({ error: "技能不存在" });
    res.json({
      id: skill.id,
      name: skill.name,
      description: skill.description,
      content: skill.content,
      prompt: mod.renderSkillPrompt(skill),
      source: skill.source,
    });
  } catch (err) {
    logger.error("skills", "读取技能失败", err instanceof Error ? err.message : String(err));
    res.status(500).json({ error: (err as Error)?.message || String(err) });
  }
});
