/**
 * 目录级用户画像（§3.2 / §3.3 / §3.4）
 *
 * #193：从「契约占位」升级为真实实现。
 * - 存储：`<dataPath>/profiles/<sha1(projectPath)>.json`（写入用户数据目录，不污染项目仓库）；
 * - 写入：每轮结束由 AgentLoop 从「本轮事实清单」规则化提炼（改动文件类型 → 技术栈，bash 命令 → 常用命令）；
 * - 注入：会话首次 run() 时把画像注入 system prompt，新会话不必重复学习项目约定；
 * - 与「会话记忆（sessions_<id>）」「全局用户画像（user_profile）」相互独立。
 *
 * 与 v2.1 冻结设计的差异：原设计把画像写进 `<projectPath>/.agent/profile.json`，
 * 现改为用户数据目录 —— 不把助手产物写进用户的代码仓库。
 */
import type { DirectoryProfileRole, DirectoryProfile } from "./directory-profile-types";
export type { DirectoryProfileRole, DirectoryProfile } from "./directory-profile-types";

import { createHash } from "crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "fs";
import { basename, join } from "path";
import { dataPath } from "../config/data-dir";
import { brandEnv } from "../config/env";
import { normalizeProjectPath } from "../session/session-manager";
import { mainAgent } from "./main-agent";

/** 画像条目上限（超出后保留最近写入） */
const MAX_ENTRIES = 200;
/** 单轮最多吸收的命令数 */
const MAX_COMMANDS_PER_ROUND = 20;

function profileDir(): string {
  // MOFORGE_PROFILE_DIR（旧 AI_TOOL_PROFILE_DIR 兼容）仅用于测试隔离，生产走用户数据目录
  return brandEnv("PROFILE_DIR") || dataPath("profiles");
}

/**
 * 目录画像文件路径：`<dataPath>/profiles/<sha1(path)>.json`。
 * 纯路径计算，无副作用（不创建目录/不读盘）。
 */
export function resolveDirectoryProfilePath(projectPath: string): string {
  const root = normalizeProjectPath(projectPath) || projectPath || "unknown";
  const hash = createHash("sha1").update(root.toLowerCase()).digest("hex").slice(0, 16);
  return join(profileDir(), `${hash}.json`);
}

/** 构造一个空的目录画像。 */
export function emptyDirectoryProfile(projectPath: string): DirectoryProfile {
  return {
    projectPath: normalizeProjectPath(projectPath) || projectPath,
    entries: [],
    role: { techStack: [], preferences: [], entryCount: 0 },
  };
}

/** 读取目录画像；文件不存在或损坏时返回空画像（不抛错）。 */
export function loadDirectoryProfile(projectPath: string): DirectoryProfile {
  const empty = emptyDirectoryProfile(projectPath);
  try {
    const file = resolveDirectoryProfilePath(projectPath);
    if (!existsSync(file)) return empty;
    const raw = JSON.parse(readFileSync(file, "utf-8")) as Partial<DirectoryProfile>;
    if (!raw || !Array.isArray(raw.entries)) return empty;
    return {
      ...empty,
      ...raw,
      entries: raw.entries.filter((e) => e && typeof e.text === "string"),
      role: { ...empty.role, ...(raw.role || {}) },
    };
  } catch {
    return empty;
  }
}

function saveDirectoryProfile(profile: DirectoryProfile): void {
  try {
    mkdirSync(profileDir(), { recursive: true });
    writeFileSync(
      resolveDirectoryProfilePath(profile.projectPath),
      JSON.stringify(profile, null, 2),
      "utf-8",
    );
  } catch {
    /* 画像写盘失败不影响主流程 */
  }
}

/** 文件扩展名 → 技术栈（覆盖当前项目常见栈） */
const EXT_TECH: Record<string, string> = {
  ".java": "Java",
  ".kt": "Kotlin",
  ".ts": "TypeScript",
  ".tsx": "React",
  ".vue": "Vue",
  ".js": "JavaScript",
  ".jsx": "React",
  ".py": "Python",
  ".go": "Go",
  ".rs": "Rust",
  ".cs": "C#",
  ".php": "PHP",
  ".rb": "Ruby",
  ".sql": "SQL",
  ".sh": "Shell",
};

/** 命令特征 → 技术栈 */
const CMD_TECH: Array<[RegExp, string]> = [
  [/\bmvn\b|\bgradle\b/i, "Maven/Gradle"],
  [/\bpnpm\b/i, "pnpm"],
  [/\bnpm\b/i, "npm"],
  [/\byarn\b/i, "Yarn"],
  [/\bpnpm\s+(run\s+)?(dev|build|test)/i, "Node.js"],
  [/\bpython\b|\bpip\b|\bpytest\b/i, "Python"],
  [/\bgo\b\s+(test|build|run)/i, "Go"],
  [/\bcargo\b/i, "Rust"],
  [/\bdocker\b|\bdocker-compose\b/i, "Docker"],
];

/** 一轮任务可提炼的事实（由 AgentLoop 的轮末事实清单提供） */
export interface DirectoryRoundFacts {
  /** 本轮执行过的命令（bash command 首行） */
  commands?: string[];
  /** 本轮改动/读取过的文件路径 */
  files?: string[];
}

/**
 * 记录一轮事实到目录画像（规则化提炼，不额外调用 LLM）。
 * 条目按 (kind, text) 去重；超过上限时保留最近写入的条目。
 */
export function recordDirectoryRound(
  projectPath: string,
  facts: DirectoryRoundFacts,
): DirectoryProfile {
  const profile = loadDirectoryProfile(projectPath);
  if (!projectPath) return profile;
  const now = Date.now();
  const push = (
    kind: DirectoryProfile["entries"][number]["kind"],
    text: string,
  ): void => {
    const t = (text || "").trim();
    if (!t) return;
    if (profile.entries.some((e) => e.kind === kind && e.text === t)) return;
    profile.entries.push({ kind, text: t, timestamp: now });
  };

  for (const file of facts.files || []) {
    const lower = file.toLowerCase();
    for (const [ext, tech] of Object.entries(EXT_TECH)) {
      if (lower.endsWith(ext)) push("tech_stack", tech);
    }
  }

  for (const command of (facts.commands || []).slice(0, MAX_COMMANDS_PER_ROUND)) {
    const firstLine = command.split("\n")[0].trim();
    if (!firstLine) continue;
    const short = firstLine.length > 60 ? firstLine.slice(0, 60) + "…" : firstLine;
    for (const [re, tech] of CMD_TECH) {
      if (re.test(firstLine)) push("tech_stack", tech);
    }
    push("habit", short);
  }

  if (profile.entries.length > MAX_ENTRIES) {
    profile.entries = profile.entries.slice(profile.entries.length - MAX_ENTRIES);
  }
  const techSet = new Set<string>(profile.role?.techStack || []);
  for (const e of profile.entries) if (e.kind === "tech_stack") techSet.add(e.text);
  profile.role = {
    ...(profile.role || {}),
    techStack: [...techSet].slice(0, 20),
    entryCount: profile.entries.length,
    updatedAt: new Date(now).toISOString(),
  };
  saveDirectoryProfile(profile);
  return profile;
}

/**
 * 渲染给 system prompt 的目录画像（长度受限，空画像返回空串）。
 */
export function renderDirectoryProfileForPrompt(
  projectPath: string,
  maxChars = 1200,
): string {
  if (!projectPath) return "";
  const profile = loadDirectoryProfile(projectPath);
  if (!profile.entries.length) return "";
  const tech = profile.role?.techStack || [];
  const habits = profile.entries
    .filter((e) => e.kind === "habit")
    .map((e) => e.text)
    .slice(-12);
  const preferences = profile.entries
    .filter((e) => e.kind === "preference")
    .map((e) => e.text)
    .slice(-8);
  const lines = [
    `[Project profile — ${basename(normalizeProjectPath(projectPath) || projectPath)}]`,
  ];
  if (tech.length) lines.push(`- 技术栈：${tech.join("、")}`);
  if (habits.length) lines.push(`- 常用命令：${habits.join("；")}`);
  if (preferences.length) lines.push(`- 偏好：${preferences.join("；")}`);
  lines.push("以下为历史沉淀的项目约定，仅供参考；与用户当前指令冲突时以当前指令为准。");
  const text = lines.join("\n");
  return text.length > maxChars ? text.slice(0, maxChars) + "…" : text;
}

/**
 * 把目录画像中的「偏好」增量同步给总 agent（MainAgent 聚合器）。
 * 技术栈/常用命令属于项目事实，不上升为全局用户偏好。
 */
export function syncDirectoryProfileToMainAgent(projectPath: string): void {
  try {
    const profile = loadDirectoryProfile(projectPath);
    for (const entry of profile.entries) {
      if (entry.kind !== "preference") continue;
      void mainAgent.recordUserBehavior("preference", entry.text);
    }
  } catch {
    /* best-effort */
  }
}
