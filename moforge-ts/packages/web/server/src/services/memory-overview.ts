/**
 * 记忆中心概览聚合（#219）。
 *
 * 设计原则：单一数据源、零新增存储、可平滑迭代。
 * - 真相源仍是 SQLite user_profile 表 + zvec 向量集合 + <dataPath>/profiles/*.json；
 * - 本模块只做「实时聚合视图」，不落库、不建表、不写文件；
 * - 因此记忆增删改后概览自动随之变化，未来要换 LLM 精炼摘要只需替换这一层。
 */
import { promises as fs, existsSync } from "fs";
import { homedir } from "os";
import { basename, join } from "path";
import { agentService } from "./agent-service.js";
import { loadBehavior, installMemoryBehaviorGates } from "./memory-behavior.js";

export interface MemoryEntry {
  kind: string;
  text: string;
  sessionId?: string;
  timestamp?: number;
}

/** 解析项目画像目录：优先 core 的 dataPath("profiles")，dist 缺符号时按数据目录铁律回退。 */
async function profilesDir(): Promise<string> {
  try {
    const core: any = await import("@moforge/core");
    if (typeof core.dataPath === "function") return String(core.dataPath("profiles"));
  } catch {
    /* 回退到用户数据目录 */
  }
  const home = homedir();
  const mofang = join(home, ".moforge", "profiles");
  if (existsSync(mofang)) return mofang;
  return join(home, ".ai-coding-tool", "profiles");
}

/** 归一化文本并按前缀去重，避免同一条记忆反复写进概览。 */
function dedupe(texts: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of texts) {
    const t = String(raw || "").trim().replace(/\s+/g, " ");
    if (!t) continue;
    const key = t.slice(0, 60).toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(t);
  }
  return out;
}

/** 读取按项目隔离的目录画像（core/directory-profile 的既有产物），单个文件损坏不影响整体。 */
async function listProjectProfiles() {
  const dir = await profilesDir();
  let files: string[] = [];
  try {
    files = (await fs.readdir(dir)).filter((f) => f.endsWith(".json"));
  } catch {
    return [];
  }
  const out: Array<{
    id: string;
    name: string;
    projectPath: string;
    entries: number;
    techStack: string[];
    preferences: string[];
    updatedAt: number;
  }> = [];
  for (const f of files) {
    const full = join(dir, f);
    try {
      const [rawText, stat] = await Promise.all([fs.readFile(full, "utf-8"), fs.stat(full)]);
      const raw = JSON.parse(rawText);
      const pp = String(raw?.projectPath || "");
      const asText = (v: unknown): string[] =>
        Array.isArray(v) ? v.map((x) => String(x)).slice(0, 8) : [];
      out.push({
        id: basename(f, ".json"),
        name: pp.split(/[\\/]/).filter(Boolean).pop() || "未命名项目",
        projectPath: pp,
        entries: Array.isArray(raw?.entries) ? raw.entries.length : 0,
        techStack: asText(raw?.role?.techStack),
        preferences: asText(raw?.role?.preferences),
        updatedAt: stat.mtimeMs,
      });
    } catch {
      /* 跳过损坏文件 */
    }
  }
  return out.sort((a, b) => b.updatedAt - a.updatedAt);
}

/** 向量集合分类：把「记忆类集合」与「代码索引」区分开，消除两者割裂感。 */
function collectionMeta(name: string, docCount: number) {
  let category = "code";
  let label = "代码索引";
  if (name === "user_profile") {
    category = "profile";
    label = "全局记忆";
  } else if (name.startsWith("sessions_")) {
    category = "session";
    label = "会话记忆";
  } else if (name === "task_steps") {
    category = "task";
    label = "任务步骤";
  }
  return { name, docCount, category, label };
}

/**
 * 构建记忆中心概览。entries 由调用方按「结构化 + 向量合并」后的既有口径传入，
 * 不重复读取真相源，保证面板列表与概览统计永远一致。
 */
export async function buildMemoryOverview(entries: MemoryEntry[]) {
  // #220：概览请求也兜底安装门禁 —— Embedding 关闭时 RAG 初始化分支不会执行，
  // 若只依赖 agent-service 的安装点，开关会退化成「只改 UI 不拦读写」。
  await installMemoryBehaviorGates(null);
  const byKind: Record<string, number> = {};
  const sessionIds = new Set<string>();
  const preferences: string[] = [];
  const questions: Array<{ text: string; ts: number }> = [];
  let oldest = 0;
  let newest = 0;

  for (const e of entries) {
    byKind[e.kind] = (byKind[e.kind] || 0) + 1;
    if (e.sessionId) sessionIds.add(e.sessionId);
    const ts = Number(e.timestamp) || 0;
    if (ts) {
      if (!oldest || ts < oldest) oldest = ts;
      if (!newest || ts > newest) newest = ts;
    }
    const text = String(e.text || "").trim();
    if (!text) continue;
    if (["preference", "planner_thinking", "interrupt_feedback"].includes(e.kind)) {
      preferences.unshift(text);
    } else if (e.kind === "user_question") {
      questions.push({ text, ts });
    }
  }

  // #220：把「提炼出的记忆」与「对话快照（user_question 原文）」分开统计，
  // 避免把逐条提问原文当成 Agent 记住的偏好呈现给用户。
  const MEMORY_KINDS = ["preference", "planner_thinking", "interrupt_feedback"];
  const memoryCount = entries.filter((e) => MEMORY_KINDS.includes(e.kind)).length;
  const summary = {
    total: entries.length,
    memoryCount,
    snapshotCount: entries.length - memoryCount,
    byKind,
    sessions: sessionIds.size,
    oldest: oldest || null,
    newest: newest || null,
    // 过滤「用户已授权执行该操作」等无信息量的小确认态，避免混进偏好摘要。
    topPreferences: dedupe(
      preferences.filter((t) => t.length >= 10 && !/^(用户已授权执行该操作|已确认|好的|收到)[。.!！ ]*$/.test(t)),
    ).slice(0, 6),
    recentTopics: dedupe(questions.sort((a, b) => b.ts - a.ts).map((q) => q.text)).slice(0, 5),
  };

  const projects = await listProjectProfiles();
  let collectionsRaw: Array<{ name: string; docCount: number }> = [];
  try {
    collectionsRaw = await agentService.getRagCollections();
  } catch {
    /* RAG 未初始化时集合为空，概览仍可读 */
  }
  const collections = (collectionsRaw || []).map((c) =>
    collectionMeta(String(c.name), Number(c.docCount) || 0),
  );
  const sessionCollections = collections.filter((c) => c.category === "session");

  const scopes = {
    global: { count: entries.length, updatedAt: newest || null },
    projects: {
      count: projects.length,
      items: projects,
      updatedAt: projects[0]?.updatedAt || null,
    },
    sessions: {
      count: sessionCollections.length,
      docs: sessionCollections.reduce((n, c) => n + c.docCount, 0),
    },
  };

  const embeddingEnabled = !!(agentService as any).ragService;
  const behavior = await loadBehavior();
  const pipeline = {
    embeddingEnabled,
    mode: embeddingEnabled ? "vector" : "structured",
    collections,
    behavior,
  };

  return { summary, scopes, pipeline, behavior };
}
