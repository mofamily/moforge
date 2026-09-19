import { Router } from "express";
import { mkdirSync, readdirSync, statSync, existsSync, readFileSync, writeFileSync } from "fs";
import { join, basename, dirname, resolve as resolvePath, relative, sep } from "path";
import { homedir, platform } from "os";
import { execFileSync, spawn } from "child_process";
import { getSessionManager, configStore } from "@ai-tool/core";
import { logger } from "../logger.js";

/** 单文件变更状态：修改 / 新增 / 删除 / 重命名 / 未跟踪 */
export type FileStatus = "M" | "A" | "D" | "R" | "??";

/** 结构化单文件变更（不含 diff 文本，用于「文件列表」master 视图，按需懒加载 diff） */
export interface FileChangeLite {
  path: string;
  status: FileStatus;
  additions: number;
  deletions: number;
}

/**
 * 项目文件浏览器相关的 REST 路由处理器集合。
 *
 * 提供项目初始化、文件树/目录浏览、文件读取与写入能力。
 * 真正的工作区根路径来自 Session 侧登记的 workspaceMap（按 sessionId 索引）。
 */
export const projectRouter: Router = Router();

/** 文件树遍历时应跳过的目录名（依赖/构建产物/版本控制等）。 */
const SKIP_DIRS = new Set(["node_modules", "dist", "build", "target", ".git", ".next", ".turbo", "__pycache__", ".cache", "coverage", "tmp"]);
/** 文件树最大递归深度，防止大仓库展开过深。 */
const MAX_DEPTH = 3;

/**
 * 递归构建目录的文件树结构。
 *
 * 跳过隐藏目录与 SKIP_DIRS；受限目录访问失败时降级为空节点，不中断整体遍历。
 *
 * @param dir 当前目录绝对路径
 * @param basePath 工作区根路径（用于计算相对路径）
 * @param depth 当前递归深度，达 MAX_DEPTH 即停止
 * @returns 文件树节点数组（含子目录 children）
 */
function buildFileTree(dir: string, basePath: string, depth: number = 0, maxDepth: number = MAX_DEPTH): any[] {
  if (depth >= maxDepth) return [];
  let entries: any[];
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  return entries
    .filter((e: any) => !e.name.startsWith(".") && !SKIP_DIRS.has(e.name))
    .map((e: any) => {
      const fullPath = join(dir, e.name);
      // 修复（问题1）：Windows 下 fullPath 用反斜杠、而 `basePath + "/"` 是正斜杠，字符串 replace 永远匹配不上，
      // 会回退成「绝对路径」写入 node.path，导致前端 findNode 按相对路径匹配失败、展开错位、目录树与真实目录不一致。
      // 改用 path.relative 统一计算相对路径（自动适配 OS 分隔符）。
      const relativePath = relative(basePath, fullPath);
      if (e.isDirectory()) {
        const recurse = depth + 1 < maxDepth;
        const children = recurse ? buildFileTree(fullPath, basePath, depth + 1, maxDepth) : [];
        return {
          path: relativePath,
          name: e.name,
          type: "directory",
          children,
          expanded: false,
          // 已递归填充则视为已加载（前端不再重复拉）；到达 maxDepth 上限留空 children，由前端懒加载更深层级
          loaded: recurse,
        };
      }
      return { path: relativePath, name: e.name, type: "file" };
    });
}

/** 单个工作区的登记信息。 */
interface WorkspaceEntry {
  rootPath: string;
  name: string;
  type: string;
}

/**
 * 工作区映射表：sessionId -> 工作区根路径等元信息。
 * 由 Session 路由创建/删除时维护，是项目文件操作查找根路径的依据。
 */
const workspaceMap = new Map<string, WorkspaceEntry>();
const sessionManager = getSessionManager();

/**
 * 登记某会话对应的工作区根路径。
 *
 * @param sessionId 会话 ID
 * @param rootPath 工作区根目录绝对路径
 * @param name 工作区显示名
 * @param type 工作区类型，默认 "default"
 */
export function setWorkspaceForSession(sessionId: string, rootPath: string, name: string, type: string = "default") {
  workspaceMap.set(sessionId, { rootPath, name, type });
}

/** 删除某会话的工作区登记。 */
export function deleteWorkspaceForSession(sessionId: string) {
  workspaceMap.delete(sessionId);
}

/**
 * 取得会话的工作区。
 *
 * 采用 cache-aside（缓存回源）模式：优先读内存 `workspaceMap`（运行时热缓存）；
 * 缓存未命中时回源到持久层（`SessionManager` → SQLite 会话记录的 `project_path`），
 * 命中后回填缓存。这样即使服务重启、或会话由其它路径（如 `/session/:id`）加载导致
 * 内存缓存冷，工作区根路径依然能从数据库解析出来，避免"刷新/重启后 rootPath 丢失、
 * 前端每次都弹工作目录选择器"的问题。
 *
 * 注意：`project_path` 已在 `saveSession` 时落库（见 session 路由），SQLite 才是
 * 工作区绑定的唯一真相源（source of truth），`workspaceMap` 仅是加速缓存。
 */
function getWorkspace(sessionId: string): WorkspaceEntry {
  const cached = workspaceMap.get(sessionId);
  if (cached && cached.rootPath) return cached;
  try {
    const meta = sessionManager.getSessionMeta(sessionId);
    // 用户明确：选中的目录即 agent 工作空间，文件树根 = projectPath（选中的目录）。
    // agent 的 workspacePath 同样落在 projectPath，二者一致，不再出现「文件树显示父目录」的错位。
    const root = meta?.projectPath?.trim();
    if (root) {
      const entry: WorkspaceEntry = {
        rootPath: root,
        name: meta!.name || root,
        type: "default",
      };
      workspaceMap.set(sessionId, entry); // 回填缓存
      return entry;
    }
  } catch {
    // 会话不存在或 DB 暂不可用：忽略，回落到空占位
  }
  return { rootPath: "", name: "", type: "unknown" };
}

/**
 * F1 路径穿越防护：将工作区根路径 basePath 与（相对）文件路径 filePath 解析为绝对路径，
 * 并校验结果仍位于 basePath 之内。越界（如 `../../etc/passwd`）时返回 null，调用方应拒绝。
 *
 * 关键点：必须基于 `resolve(basePath, filePath)` 再与 `resolve(basePath)` 前缀比较，
 * 不能仅用字符串拼接 + startsWith（符号链接/大小写/混合分隔符会绕过）。base 之后必须
 * 紧跟 `sep`（或恰好等于 base），否则 `/workspaceA-evil` 会被 `/workspaceA` 误判为子路径。
 *
 * @param basePath 工作区根（绝对路径）
 * @param filePath 用户传入的相对路径
 * @returns 受约束的绝对路径；越界返回 null
 */
function resolveWithinRoot(basePath: string, filePath: string | undefined): string | null {
  if (!filePath) return null;
  const base = resolvePath(basePath);
  const full = resolvePath(basePath, filePath);
  if (full === base || full.startsWith(base + sep)) return full;
  return null;
}

/** GET /info?workspaceId= — 返回工作区根路径/名称/类型。 */
projectRouter.get("/info", (req, res) => {
  const sessionId = req.query.workspaceId as string;
  const ws = getWorkspace(sessionId);
  res.json(ws.rootPath ? ws : { rootPath: "", name: "", type: "unknown" });
});

/**
 * 从起始目录向上查找 pnpm monorepo 仓库根（含 pnpm-workspace.yaml 的目录）。
 *
 * 用于开发期解析 WORKSPACE_ROOT 默认值 `<仓库根>/workspace/`。
 * 最多向上查 10 层，避免在异常路径下死循环。
 *
 * @param startDir 起始目录（一般为 process.cwd()）
 * @returns 仓库根绝对路径；找不到返回 null（如打包发布后无源码仓库）
 */
function findRepoRoot(startDir: string): string | null {
  let dir = resolvePath(startDir);
  for (let i = 0; i < 10; i++) {
    if (existsSync(join(dir, "pnpm-workspace.yaml"))) return dir;
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return null;
}

/**
 * 解析 WORKSPACE_ROOT（默认工作空间根，§2.2 两层目录模型 v2.1）。
 *
 * 优先级：
 * 1. `~/.ai-coding-tool/config.json` 的 `workspaceRoot`（用户显式配置，打包后主要途径）——
 *    不存在则创建（用户显式意图，允许副作用）；
 * 2. 开发期：`<仓库根>/workspace/`（向上找 pnpm-workspace.yaml），不存在则创建；
 * 3. 兜底：`~/ai-coding-tool-workspace`（仅当已存在）→ 用户主目录 → 进程 cwd。
 *
 * @returns path=解析结果；source=命中的层级（config/repo/fallback）
 */
async function resolveWorkspaceRoot(): Promise<{ path: string; source: string }> {
  // 1) 用户显式配置
  try {
    const cfg = await configStore.load();
    const configured = (cfg as { workspaceRoot?: string }).workspaceRoot;
    if (configured) {
      if (!existsSync(configured)) mkdirSync(configured, { recursive: true });
      return { path: configured, source: "config" };
    }
  } catch { /* 配置读取失败，继续走默认解析 */ }

  // 2) 开发期：<仓库根>/workspace/
  const repoRoot = findRepoRoot(process.cwd());
  if (repoRoot) {
    const ws = join(repoRoot, "workspace");
    try {
      if (!existsSync(ws)) mkdirSync(ws, { recursive: true });
      return { path: ws, source: "repo" };
    } catch { /* 创建失败（只读盘等），继续兜底 */ }
  }

  // 3) 兜底：历史默认目录 → home → cwd
  const home = homedir();
  const legacy = join(home, "ai-coding-tool-workspace");
  const path = existsSync(legacy) ? legacy : (home && existsSync(home) ? home : process.cwd());
  return { path, source: "fallback" };
}

/**
 * GET /default-workspace — 返回默认工作空间根（WORKSPACE_ROOT）。
 *
 * 解析优先级见 {@link resolveWorkspaceRoot}：config.workspaceRoot →
 * `<仓库根>/workspace/` → 兜底本机可写目录。响应保持旧字段兼容
 * （path/exists/suggested），新增 source 标识命中层级。
 */
projectRouter.get("/default-workspace", async (_req, res) => {
  try {
    const { path, source } = await resolveWorkspaceRoot();
    res.json({ path, exists: existsSync(path), suggested: path, source });
  } catch (err: any) {
    res.status(500).json({ error: err?.message || String(err), path: process.cwd() });
  }
});

/**
 * POST /open-in-explorer — 在系统文件管理器中打开指定目录。
 *
 * 供前端任务卡/会话列表的「打开目录」按钮使用（§2.5）。
 * 仅接受已存在的目录路径；按平台分发 explorer / open / xdg-open。
 * 注：explorer.exe 即使成功也可能返回非 0 退出码，故用 spawn 忽略退出码。
 */
projectRouter.post("/open-in-explorer", (req, res) => {
  const { path } = req.body || {};
  if (!path || typeof path !== "string") {
    return res.status(400).json({ error: "path is required" });
  }
  const abs = resolvePath(path);
  if (!existsSync(abs)) {
    return res.status(404).json({ error: `目录不存在: ${abs}` });
  }
  try {
    const plat = platform();
    const cmd = plat === "win32" ? "explorer" : plat === "darwin" ? "open" : "xdg-open";
    const child = spawn(cmd, [abs], { detached: true, stdio: "ignore" });
    child.on("error", () => { /* 启动失败不致命，前端提示即可 */ });
    child.unref();
    res.json({ ok: true, path: abs });
  } catch (err: any) {
    res.status(500).json({ error: err?.message || String(err) });
  }
});

/** POST /init — 初始化项目目录：确保路径存在、登记工作区并返回文件树。 */
projectRouter.post("/init", (req, res) => {
  const { path, workspaceId } = req.body || {};
  if (!path) return res.status(400).json({ error: "path is required" });
  try {
    const meta = workspaceId ? sessionManager.getSessionMeta(workspaceId) : undefined;
    // 问题2 修复（用户澄清）：文件树构建根 = 选中的目录（层1 projectPath）= agent cwd，二者严格一致。
    // 入参 path 即前端选中的目录；workspaceDir（层2 任务子目录）仅作逻辑分组记录，不作为文件树根/cwd。
    const buildRoot = path;
    if (!existsSync(buildRoot)) mkdirSync(buildRoot, { recursive: true });
    const entry: WorkspaceEntry = {
      rootPath: buildRoot,
      name: basename(buildRoot),
      type: "default",
    };
    if (workspaceId) {
      workspaceMap.set(workspaceId, entry);
      const m = sessionManager.getSessionMeta(workspaceId);
      if (m) {
        const messages = sessionManager.loadSession(workspaceId);
        // F5: 仅当 projectPath 真正变化时才重写 workspaceDir;旧子目录指向旧目录,失效则重置为空,
        // 让 guardedRun 回退新 projectPath 并懒重建任务隔离子目录。
        const projectChanged = !!m.projectPath && m.projectPath !== path;
        const newWorkspaceDir = projectChanged ? '' : (m.workspaceDir ?? undefined);
        sessionManager.saveSession(
          workspaceId,
          m.name,
          messages,
          path,
          m.model,
          newWorkspaceDir,
        );
      }
    }
    const files = buildFileTree(buildRoot, buildRoot, 0, MAX_DEPTH);
    res.json({ ...entry, files });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

/** GET /files?workspaceId= — 返回工作区当前文件树（失败安全：返回空数组）。
 *  - 不带 path：返回根目录 MAX_DEPTH 层文件树（node.path 为相对根的路径）。
 *  - 带 path（前端懒加载展开目录时）：返回该子目录的直接子项（单层），目录节点 loaded:false，
 *    由前端继续按需懒加载更深层级。path 经 resolveWithinRoot 约束在工作区内，越界返回空数组。 */
projectRouter.get("/files", (req, res) => {
  const sessionId = req.query.workspaceId as string;
  const subPath = req.query.path as string | undefined;
  const ws = getWorkspace(sessionId);
  const rootPath = ws.rootPath;
  if (!rootPath || !existsSync(rootPath)) return res.json([]);
  try {
    if (subPath) {
      const full = resolveWithinRoot(rootPath, subPath);
      if (!full) return res.json([]);
      const tree = buildFileTree(full, rootPath, 0, 1);
      res.json(tree);
    } else {
      const files = buildFileTree(rootPath, rootPath, 0, MAX_DEPTH);
      res.json(files);
    }
  } catch {
    res.json([]);
  }
});

/** GET /file?path=&workspaceId= — 读取工作区内某文件的文本内容。 */
projectRouter.get("/file", (req, res) => {
  const { path: filePath, workspaceId } = req.query;
  if (!filePath) return res.status(400).json({ error: "path is required" });
  const ws = getWorkspace(workspaceId as string);
  const basePath = ws.rootPath;
  if (!basePath) return res.status(404).json({ error: "未选择工作区，请先初始化项目目录", path: filePath });

  // F1：路径穿越防护——越界一律 403
  const fullPath = resolveWithinRoot(basePath, filePath as string);
  if (!fullPath) {
    logger.warn("project", `拒绝路径穿越读取尝试: ${String(filePath)} (base=${basePath})`);
    return res.status(403).json({ error: "非法路径：超出工作区根目录", path: filePath });
  }

  try {
    const content = readFileSync(fullPath, "utf-8");
    res.json({ path: filePath, content });
  } catch (err: any) {
    // F4：消除静默吞错——文件不存在明确 404，其它错误如实 500（带日志），不再静默返回空内容
    if (err?.code === "ENOENT") {
      return res.status(404).json({ error: "文件不存在", path: filePath });
    }
    logger.error("project", `读取文件失败: ${fullPath}`, err?.message);
    return res.status(500).json({ error: err?.message || "读取文件失败" });
  }
});

/** PUT /file — 写入（含创建父目录）工作区内某文件内容。 */
projectRouter.put("/file", (req, res) => {
  const { path: filePath, content, workspaceId } = req.body || {};
  if (!filePath || content === undefined) return res.status(400).json({ error: "path and content are required" });
  const ws = getWorkspace(workspaceId as string);
  const basePath = ws.rootPath;
  if (!basePath) return res.status(404).json({ error: "未选择工作区，请先初始化项目目录" });

  // F1：路径穿越防护——越界一律 403
  const fullPath = resolveWithinRoot(basePath, filePath as string);
  if (!fullPath) {
    logger.warn("project", `拒绝路径穿越写入尝试: ${String(filePath)} (base=${basePath})`);
    return res.status(403).json({ error: "非法路径：超出工作区根目录", path: filePath });
  }

  try {
    const dir = dirname(fullPath);
    if (!existsSync(dir)) {
      mkdirSync(dir, { recursive: true });
    }
    writeFileSync(fullPath, content, "utf-8");
    res.json({ path: filePath, saved: true });
  } catch (err: any) {
    logger.error("project", `写入文件失败: ${fullPath}`, err?.message);
    res.status(500).json({ error: err.message });
  }
});

/**
 * POST /mkdir — 在指定路径下创建子目录（问题11/§4.11.2）。
 * 校验 name 仅允许字母数字下划线短横线，路径须存在（防止在工作区外建目录）。
 */
projectRouter.post("/mkdir", (req, res) => {
  const { path: basePath, name } = req.body || {};
  if (!basePath || !name) return res.status(400).json({ error: "path and name are required" });
  if (!/^[a-zA-Z0-9_-]+$/.test(name)) {
    return res.status(400).json({ error: "name must be alphanumeric, underscore, or hyphen only" });
  }
  if (!existsSync(basePath)) {
    return res.status(400).json({ error: "base path does not exist" });
  }
  const newPath = join(basePath, name);
  try {
    mkdirSync(newPath, { recursive: false });
    res.json({ path: newPath });
  } catch (err: any) {
    if (err.code === "EEXIST") {
      return res.status(409).json({ error: "directory already exists", path: newPath });
    }
    res.status(500).json({ error: err.message });
  }
});

/** GET /dirs?path= — 浏览目录（仅目录），返回子目录列表、父目录与当前路径。 */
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

// ----------------------------------------------------------------------------
// Git 变更记录相关端点（P2-4：右列「变更记录」可展开查看 diff / log）
// ----------------------------------------------------------------------------

/** 在指定仓库目录下执行 git 命令；成功返回 stdout，失败（非仓库/无输出）返回空串。 */
function runGitCommand(args: string[], cwd: string): string {
  try {
    return execFileSync("git", args, { cwd, encoding: "utf-8", maxBuffer: 16 * 1024 * 1024 });
  } catch {
    return "";
  }
}

/** 解析 git status --porcelain 输出，将未提交改动归类。 */
function parseGitStatus(porcelain: string): {
  modified: string[]; added: string[]; deleted: string[]; untracked: string[]; renamed: string[];
} {
  const result: { modified: string[]; added: string[]; deleted: string[]; untracked: string[]; renamed: string[] } = {
    modified: [], added: [], deleted: [], untracked: [], renamed: [],
  };
  for (const raw of porcelain.split("\n")) {
    if (!raw.trim() || raw.startsWith("##")) continue;
    const x = raw[0];
    const y = raw[1];
    const filePath = raw.slice(3).trim();
    if (x === "?" && y === "?") result.untracked.push(filePath);
    else if (x === "R" || y === "R") result.renamed.push(filePath);
    else if (x === "D" || y === "D") result.deleted.push(filePath);
    else if (x === "A" || y === "A") result.added.push(filePath);
    else result.modified.push(filePath);
  }
  return result;
}

/** 解析 git log --shortstat 批量输出（按 \x1e 拆分记录）。 */
function parseGitCommits(logRaw: string): Array<{
  hash: string; author: string; date: string; message: string; shortstat: string;
}> {
  const records = logRaw.split("\x1e").map((r) => r.trim()).filter(Boolean);
  return records.map((rec) => {
    const parts = rec.split("\x1f");
    const hash = parts[0] || "";
    const author = parts[1] || "";
    const date = parts[2] || "";
    const rest = parts.slice(3).join("\x1f");
    const m = rest.match(/^(.*?)(?:\n\s*(\d+ files? changed[^\n]*))?$/s);
    const message = (m?.[1] || rest).trim();
    const shortstat = m?.[2]?.trim() || "";
    return { hash, author, date, message, shortstat };
  });
}

/**
 * 解析 `git diff --numstat` / `git show --numstat` 输出，建立「文件路径 → 增删行数」映射。
 * 每行格式：`<additions>\t<deletions>\t<path>`；二进制文件两项为 `-`；路径可能含空格。
 */
function parseNumstat(raw: string): Map<string, { additions: number; deletions: number }> {
  const map = new Map<string, { additions: number; deletions: number }>();
  for (const line of raw.split("\n")) {
    if (!line.trim()) continue;
    const parts = line.split("\t");
    const addRaw = parts[0];
    const delRaw = parts[1];
    const path = parts.slice(2).join("\t");
    if (!path) continue;
    const additions = addRaw === "-" ? 0 : parseInt(addRaw, 10) || 0;
    const deletions = delRaw === "-" ? 0 : parseInt(delRaw, 10) || 0;
    map.set(path, { additions, deletions });
  }
  return map;
}

/** 将 porcelain 状态字符归一化为单字符 FileStatus。 */
function statusChar(x: string, y: string): FileStatus {
  if (x === "?" && y === "?") return "??";
  if (x === "R" || y === "R") return "R";
  if (x === "D" || y === "D") return "D";
  if (x === "A" || y === "A") return "A";
  return "M";
}

/** 取重命名后的「新路径」（porcelain 形如 `old -> new`）。 */
function renamedNewPath(raw: string): string {
  if (raw.includes(" -> ")) return raw.split(" -> ").pop() as string;
  return raw;
}

/** 构建未提交改动的结构化文件列表（状态 + 增删行数，不含 diff）。 */
function getUncommittedFiles(root: string): FileChangeLite[] {
  const porcelain = runGitCommand(["status", "--porcelain", "-b"], root);
  const numstat = runGitCommand(["diff", "HEAD", "--numstat"], root);
  const counts = parseNumstat(numstat);
  const files: FileChangeLite[] = [];
  for (const raw of porcelain.split("\n")) {
    if (!raw.trim() || raw.startsWith("##")) continue;
    const x = raw[0];
    const y = raw[1];
    const rawPath = raw.slice(3).trim();
    const status = statusChar(x, y);
    const path = status === "R" ? renamedNewPath(rawPath) : rawPath;
    const c = counts.get(path);
    files.push({ path, status, additions: c?.additions ?? 0, deletions: c?.deletions ?? 0 });
  }
  return files;
}

/** 构建某次提交的结构化文件列表（状态 + 增删行数，不含 diff）。 */
function getCommitFiles(hash: string, root: string): FileChangeLite[] {
  const nameStatus = runGitCommand(["show", hash, "--name-status", "--format="], root);
  const numstat = runGitCommand(["show", hash, "--numstat", "--format="], root);
  const counts = parseNumstat(numstat);
  const known: FileStatus[] = ["M", "A", "D", "R", "??"];
  const files: FileChangeLite[] = [];
  for (const line of nameStatus.split("\n")) {
    if (!line.trim()) continue;
    const parts = line.split("\t");
    const code = parts[0] || "M";
    // 仅接受已知状态字符（M/A/D/R/??）；罕见的非标准状态（如复制 C）归一为 M，避免前端渲染空徽标
    const status: FileStatus = (known.includes(code[0] as FileStatus) ? code[0] : "M") as FileStatus;
    const path = parts[parts.length - 1]; // 重命名时取新路径
    const c = counts.get(path);
    files.push({ path, status, additions: c?.additions ?? 0, deletions: c?.deletions ?? 0 });
  }
  return files;
}

/** 解析仓库根路径：优先 repo 查询参数，其次按 workspaceId 从映射表取。 */
function resolveRepoRoot(req: any): string {
  const repo = req.query.repo as string | undefined;
  if (repo) return repo;
  const wsId = req.query.workspaceId as string | undefined;
  if (wsId) return getWorkspace(wsId).rootPath;
  return "";
}

/**
 * GET /git/changes — 返回未提交改动（status + diff）与最近提交历史。
 * 非 Git 仓库时返回 isRepo:false 的空结构，前端据此提示。
 */
projectRouter.get("/git/changes", (req, res) => {
  const root = resolveRepoRoot(req);
  if (!root || !existsSync(join(root, ".git"))) {
    return res.json({
      rootPath: root,
      isRepo: false,
      status: { modified: [], added: [], deleted: [], untracked: [], renamed: [] },
      diff: "",
      commits: [],
    });
  }
  try {
    const limit = Math.max(1, Math.min(50, parseInt((req.query.limit as string) || "20", 10)));
    const porcelain = runGitCommand(["status", "--porcelain", "-b"], root);
    const status = parseGitStatus(porcelain);
    const diff = runGitCommand(["diff", "HEAD"], root);
    const logRaw = runGitCommand(
      ["log", `-n${limit}`, "--shortstat", "--date=short", "--pretty=format:%H%x1f%an%x1f%ad%x1f%s%x1e"],
      root,
    );
    const commits = parseGitCommits(logRaw);
    // 变更记录 master-detail：未提交改动的结构化文件列表（含状态/增删行数，不含 diff），供前端先渲染「文件列表」
    const uncommittedFiles = getUncommittedFiles(root);
    res.json({ rootPath: root, isRepo: true, status, diff, commits, uncommittedFiles });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

/**
 * GET /git/commit — 返回某次提交的结构化文件列表（状态/增删行数，不含 diff）+ 完整 diff（向后兼容）。
 * 前端先渲染 `files` 列表，点击具体文件时再经 /git/file-diff 懒加载单文件 diff。
 */
projectRouter.get("/git/commit", (req, res) => {
  const root = resolveRepoRoot(req);
  const hash = req.query.hash as string;
  if (!root || !hash) return res.status(400).json({ error: "repo and hash are required" });
  try {
    const diff = runGitCommand(["show", "--format=", hash], root);
    const files = getCommitFiles(hash, root);
    res.json({ hash, diff, files });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

/**
 * GET /git/uncommitted — 仅返回未提交改动的结构化文件列表（供变更记录按需刷新 master 视图，不携带 diff）。
 */
projectRouter.get("/git/uncommitted", (req, res) => {
  const root = resolveRepoRoot(req);
  if (!root || !existsSync(join(root, ".git"))) {
    return res.json({ rootPath: root, isRepo: false, files: [] });
  }
  try {
    const files = getUncommittedFiles(root);
    res.json({ rootPath: root, isRepo: true, files });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

/**
 * GET /git/file-diff — 懒加载单文件 diff（master-detail 的 detail 视图）。
 * 有 hash 取该提交的单文件 diff；无 hash 取未提交改动（git diff HEAD -- <file>）；
 * 未跟踪文件（无 diff）回退为「整文件作为新增」的伪 diff，保证详情区有内容可展示。
 */
projectRouter.get("/git/file-diff", (req, res) => {
  const root = resolveRepoRoot(req);
  const file = req.query.file as string;
  const hash = req.query.hash as string | undefined;
  if (!root || !file) return res.status(400).json({ error: "repo and file are required" });
  if (!existsSync(join(root, ".git"))) return res.json({ path: file, diff: "" });
  try {
    let diff = "";
    if (hash) {
      diff = runGitCommand(["show", hash, "--format=", "--", file], root);
    } else {
      diff = runGitCommand(["diff", "HEAD", "--", file], root);
      if (!diff.trim() && existsSync(join(root, file))) {
        const content = readFileSync(join(root, file), "utf-8");
        const lines = content.split("\n");
        diff =
          `diff --git a/${file} b/${file}\n` +
          `new file mode 100644\n` +
          `--- /dev/null\n` +
          `+++ b/${file}\n` +
          lines.map((l) => `+${l}`).join("\n") +
          "\n";
      }
    }
    res.json({ path: file, diff });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});
