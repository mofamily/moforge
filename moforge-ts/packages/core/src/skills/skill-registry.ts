/**
 * 技能（Skill）注册表 · #231/P07
 *
 * 技能 = 一段可复用的 Markdown 指令，放在以下任一目录，文件名即技能 id：
 * - `<dataDir>/skills/<name>.md`        —— 用户全局技能（~/.moforge/skills/）
 * - `<workspace>/.moforge/skills/<name>.md` —— 项目级技能（随项目走）
 * - `<workspace>/.skills/<name>.md`     —— 兼容旧布局
 *
 * 文件格式（可选 front matter，缺失时用文件名与首段正文兜底）：
 * ```md
 * ---
 * name: 代码审查
 * description: 按团队规范审查改动
 * ---
 * 正文：这段会被注入到本轮对话……
 * ```
 *
 * 设计取向：**单一数据源 + 零新增存储 + 只读扫描**。技能只是文本，
 * 不落 DB、不建索引；CLI / Web / 桌面端共用本模块，避免各端解析漂移。
 */
import fs from "node:fs";
import path from "node:path";
import { dataPath } from "../config/data-dir.js";

export interface SkillEntry {
  /** 技能 id（文件名，不含扩展名） */
  id: string;
  /** 展示名（front matter name，缺省用 id） */
  name: string;
  /** 一句话说明（front matter description，缺省取正文首行） */
  description: string;
  /** 去掉 front matter 后的正文 */
  content: string;
  /** 来源：global / project / legacy */
  source: "global" | "project" | "legacy";
  /** 文件绝对路径（仅供展示，不下发给未授权方） */
  filePath: string;
}

const MAX_SKILL_BYTES = 64 * 1024;

function parseFrontMatter(raw: string): { meta: Record<string, string>; body: string } {
  const meta: Record<string, string> = {};
  // #232 审核修正：Windows 编辑器（记事本 / 部分 IDE）保存的 UTF-8 BOM 会让 startsWith("---")
  // 判定失败 → front matter 完全不被识别（name 回退成 id、description 变成 "---"、正文残留原文）。
  const text = raw.replace(/^\uFEFF/, "");
  if (!text.startsWith("---")) return { meta, body: text };
  const end = text.indexOf("\n---", 3);
  if (end === -1) return { meta, body: text };
  const head = text.slice(3, end);
  for (const line of head.split(/\r?\n/)) {
    const m = /^\s*([\w-]+)\s*:\s*(.+?)\s*$/.exec(line);
    if (m) meta[m[1].toLowerCase()] = m[2];
  }
  return { meta, body: text.slice(end + 4).replace(/^\s*\n/, "") };
}

function readDir(dir: string, source: SkillEntry["source"], out: Map<string, SkillEntry>): void {
  let names: string[];
  try {
    names = fs.readdirSync(dir).filter((n) => /\.md$/i.test(n));
  } catch {
    return; // 目录不存在/无权限：静默跳过
  }
  for (const file of names) {
    const id = file.replace(/\.md$/i, "");
    if (!/^[\w\u4e00-\u9fa5.-]+$/.test(id)) continue; // 防奇怪文件名注入
    const filePath = path.join(dir, file);
    try {
      // #232 审核修正（安全）：statSync / readFileSync 默认**跟随符号链接**。项目级
      // `<workspace>/.moforge/skills/` 随仓库分发，攻击者放一个指向仓库外的 symlink，
      // 即可让本进程读到任意本地文件，并经 renderSkillPrompt 注入 LLM 上下文外送 ——
      // 等于开了一条「读本地任意文件 → 送给云端模型」的数据泄漏通道。
      // 这里用 lstat 拒绝一切符号链接（与 core protected-path 的 fail-closed 思路一致）。
      const lstat = fs.lstatSync(filePath);
      if (lstat.isSymbolicLink()) continue;
      const stat = fs.statSync(filePath);
      if (!stat.isFile() || stat.size > MAX_SKILL_BYTES) continue;
      const raw = fs.readFileSync(filePath, "utf-8");
      const { meta, body } = parseFrontMatter(raw);
      const firstLine = body.split(/\r?\n/).find((l) => l.trim())?.trim() || "";
      out.set(id, {
        id,
        name: meta.name || id,
        description: meta.description || firstLine.slice(0, 120),
        content: body.trim(),
        source,
        filePath,
      });
    } catch { /* 单个文件读失败不影响其它技能 */ }
  }
}

/** 列出可用技能：项目级覆盖同名全局技能（优先级 project > global > legacy）。 */
export function listSkills(workspacePath?: string): SkillEntry[] {
  const out = new Map<string, SkillEntry>();
  // #232 审核修正：Map.set 是「后写覆盖」，所以**扫描顺序即优先级**。
  // 旧顺序 global → legacy → project 让 legacy 压过 global，与上方注释声明的
  // project > global > legacy 相反（用户放在全局目录的技能会被项目里的遗留目录悄悄顶掉）。
  // 改为先 legacy、再 global、最后 project，使实际优先级与注释一致。
  const ws = typeof workspacePath === "string" ? workspacePath.trim() : "";
  if (ws) readDir(path.join(ws, ".skills"), "legacy", out);
  readDir(dataPath("skills"), "global", out);
  if (ws) readDir(path.join(ws, ".moforge", "skills"), "project", out);
  return [...out.values()]
    .filter((s) => s.content.length > 0)
    .sort((a, b) => a.id.localeCompare(b.id));
}

/** 按 id 取单个技能；不存在返回 null。 */
export function getSkill(id: string, workspacePath?: string): SkillEntry | null {
  const wanted = String(id || "").trim();
  if (!wanted) return null;
  return listSkills(workspacePath).find((s) => s.id === wanted) || null;
}

/** 把技能正文包装成可注入对话的指令块（与 @ 引用注入同一口径）。 */
export function renderSkillPrompt(skill: SkillEntry): string {
  return `--- 技能：${skill.name}（${skill.id}）---\n请按以下技能指令完成本次任务：\n\n${skill.content}`;
}
