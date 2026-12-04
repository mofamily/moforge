/**
 * project-context.ts - 项目上下文管理
 *
 * 探测当前工作区的技术栈类型（node/java/python/go/...），
 * 解析项目规则文件（.moforgerc / .cursorrules），
 * 并构建可供模型检索的本地文件索引。
 */

import { promises as fs } from "fs";
import path from "path";
import type { ProjectInfo, FileContext } from "../types";

/**
 * .moforgerc 结构化配置
 *
 * 格式示例:
 *   # Behavior Rules
 *   - 使用 TypeScript 编写代码
 *   - 所有函数需要 JSDoc 注释
 *
 *   # Security
 *   allowed_commands: git, npm, node, cargo
 *   allowed_paths: src/, tests/, docs/
 *
 *   # Settings
 *   model: qwen-plus
 */
export interface MofangrcConfig {
  /** 行为规则文本（注入 system prompt） */
  behavior: string;
  /** 额外允许的 shell 命令 */
  allowedCommands?: string[];
  /** 额外允许的文件路径模式 */
  allowedPaths?: string[];
  /** 项目指定的默认模型 */
  model?: string;
}

/**
 * 简单 KV 解析器，从 # Section 格式的文本中提取结构化配置
 */
function parseMofangrc(content: string): MofangrcConfig {
  const lines = content.split("\n");
  // 当前所在区块：文件开头（遇到第一个 # 标题前）的所有内容都归到 behavior 行为规则。
  let currentSection = "behavior";
  const sections: Record<string, string[]> = { behavior: [] };

  for (const line of lines) {
    const trimmed = line.trim();
    // 以 `# ` 开头的行视为区块标题（如 `# Security`）。注意普通注释行以 `#` 后无空格开头，不会被误判。
    if (trimmed.startsWith("# ")) {
      const sectionName = trimmed.replace(/^#\s+/, "").toLowerCase();
      // 仅识别三种合法区块名（含别名如 "behavior rules"），其余标题行当作普通文本。
      if (
        ["behavior", "behavior rules", "security", "security rules", "settings"].includes(
          sectionName,
        )
      ) {
        currentSection = sectionName.startsWith("behavior")
          ? "behavior"
          : sectionName.startsWith("security")
            ? "security"
            : "settings";
        sections[currentSection] = sections[currentSection] || [];
        continue;
      }
    }
    // 非标题行：追加到当前区块（保留原始换行，供后续按 key: value 解析）。
    (sections[currentSection] ??= []).push(line);
  }

  // 行为规则 = behavior 区块去掉行内 `#` 注释后的纯文本，将整体注入 system prompt。
  const behavior = sections.behavior
    .filter((l) => !l.trimStart().startsWith("#"))
    .join("\n")
    .trim();

  const config: MofangrcConfig = { behavior };

  const securityLines = (sections.security || []).join("\n");
  const allowedCommands = securityLines.match(/allowed_commands\s*:\s*(.+)/i);
  if (allowedCommands) {
    config.allowedCommands = allowedCommands[1]
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
  }
  const allowedPaths = securityLines.match(/allowed_paths\s*:\s*(.+)/i);
  if (allowedPaths) {
    config.allowedPaths = allowedPaths[1]
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
  }

  const settingsLines = (sections.settings || []).join("\n");
  const model = settingsLines.match(/model\s*:\s*(.+)/i);
  if (model) {
    config.model = model[1].trim();
  }

  return config;
}

/**
 * 文件标记 → 项目类型 的映射，用于顶层目录快速探测。
 * 含通配符（如 *.csproj）的项按后缀匹配，其余按精确文件名匹配。
 */
// 顶层「标记文件 → 项目类型」映射，用于无递归的快速探测。
// 约定：含 '*' 的键（如 *.csproj）按「后缀匹配」处理；其余键按精确文件名匹配（见 detectProject）。
const PROJECT_MARKERS: Record<string, string> = {
  "package.json": "node",
  "pom.xml": "java",
  "build.gradle": "java",
  "build.gradle.kts": "java",
  "requirements.txt": "python",
  "pyproject.toml": "python",
  "setup.py": "python",
  "go.mod": "go",
  "Cargo.toml": "rust",
  "Cargo.lock": "rust",
  "composer.json": "php",
  Gemfile: "ruby",
  "*.csproj": "dotnet",
  "*.sln": "dotnet",
};

/**
 * 项目上下文管理器 — 探测项目类型、读取规则、构建文件索引。
 *
 * 典型流程：detectProject() 识别语言与依赖；
 * loadMofangrc()/loadProjectRules() 读取行为与安全规则；
 * findRelevantFiles() 按关键词检索相关文件，作为上下文提供给模型。
 */
export class ProjectContextManager {
  /** 项目根路径（已 path.resolve 绝对化） */
  private rootPath: string;
  /** 已探测到的项目信息，命中后缓存以避免重复 IO */
  private projectInfo: ProjectInfo | null = null;
  /** 相对路径 → 文件内容 的内存索引，供 findRelevantFiles 检索 */
  private fileIndex: Map<string, string> = new Map();
  /** 解析后的 .gitignore 忽略规则（相对路径片段） */
  private gitignorePatterns: string[] = [];

  /**
   * @param rootPath 项目根目录，默认当前工作目录
   */
  constructor(rootPath: string = process.cwd()) {
    this.rootPath = path.resolve(rootPath);
  }

  /**
   * 自动检测项目类型
   */
  async detectProject(): Promise<ProjectInfo> {
    // 命中缓存直接返回，避免每次对话都重新枚举目录（IO 成本高）。
    // 注意：本类未提供主动失效接口——若项目结构在运行期变化，需新建 ProjectContextManager 实例以重新探测。
    if (this.projectInfo) return this.projectInfo;

    const files = await this.listTopLevelFiles();
    let projectType: ProjectInfo["type"] = "unknown";
    const configFiles: string[] = [];

    // 遍历标记映射：通配项按后缀、精确项按文件名判断是否存在；命中即认定项目类型。
    // 注意：多个标记命中时后者会覆盖前者（顺序取决于 Object.entries），故标记间应互斥。
    for (const [marker, type] of Object.entries(PROJECT_MARKERS)) {
      const isGlob = marker.includes("*");
      const found = isGlob
        ? files.some((f) => f.endsWith(marker.replace("*", "")))
        : files.includes(marker);
      if (found) {
        projectType = type as ProjectInfo["type"];
        configFiles.push(marker);
      }
    }

    const name = path.basename(this.rootPath);
    this.projectInfo = {
      type: projectType,
      name,
      rootPath: this.rootPath,
      configFiles,
      structSummary: "",
    };

    if (projectType !== "unknown") {
      this.projectInfo.structSummary = await this.buildSummary(projectType);
    }

    return this.projectInfo;
  }

  private async listTopLevelFiles(): Promise<string[]> {
    try {
      const entries = await fs.readdir(this.rootPath);
      return entries.filter((e) => !e.startsWith(".") && !e.startsWith("node_modules"));
    } catch {
      return [];
    }
  }

  private async buildSummary(type: ProjectInfo["type"]): Promise<string> {
    try {
      const entries = await fs.readdir(this.rootPath, { withFileTypes: true });
      const dirs = entries
        .filter(
          (e) =>
            e.isDirectory() &&
            !e.name.startsWith(".") &&
            e.name !== "node_modules" &&
            e.name !== "target",
        )
        .map((e) => e.name);
      const topFiles = entries
        .filter((e) => e.isFile() && !e.name.startsWith("."))
        .map((e) => e.name);
      const configSummary = await this.readConfigSummary(type);
      // 截断到前 8 项目录/文件，避免根目录文件过多时 structSummary 过长污染上下文。
      return `Type: ${type}, Dirs: ${dirs.slice(0, 8).join(", ")}, Files: ${topFiles.slice(0, 8).join(", ")}${configSummary ? "\nConfig: " + configSummary : ""}`;
    } catch {
      return `Type: ${type}`;
    }
  }

  /**
   * 深度读取项目配置文件，提取依赖、脚本、框架等关键信息。
   */
  private async readConfigSummary(type: string): Promise<string> {
    try {
      // 针对每种技术栈，读取其标志性配置文件并提炼「依赖/模块/脚本」等关键画像。
      // 这些摘要会拼进 structSummary，让模型快速了解项目构成，无需通读全部文件。
      switch (type) {
        case "node": {
          const pkgRaw = await fs.readFile(path.join(this.rootPath, "package.json"), "utf-8");
          const pkg = JSON.parse(pkgRaw);
          const deps = { ...pkg.dependencies, ...pkg.devDependencies };
          const depNames = Object.keys(deps).slice(0, 20).join(", ");
          const scripts = Object.keys(pkg.scripts || {})
            .slice(0, 10)
            .join(", ");
          return `Name: ${pkg.name || "unknown"}, Deps: ${depNames}${scripts ? ", Scripts: " + scripts : ""}`;
        }
        case "java": {
          const pomPath = path.join(this.rootPath, "pom.xml");
          const pomRaw = await fs.readFile(pomPath, "utf-8");
          const artifactMatch = pomRaw.match(/<artifactId>(\S+)<\/artifactId>/);
          const deps = [...pomRaw.matchAll(/<groupId>(\S+)<\/groupId>/g)]
            .map((m) => m[1])
            .slice(0, 10)
            .join(", ");
          return `Artifact: ${artifactMatch?.[1] || "unknown"}, Groups: ${deps}`;
        }
        case "python": {
          const reqPath = path.join(this.rootPath, "requirements.txt");
          if (await this.fileExists(reqPath)) {
            const deps = (await fs.readFile(reqPath, "utf-8"))
              .split("\n")
              .filter((l) => l.trim() && !l.startsWith("#"))
              .slice(0, 15)
              .join(", ");
            return `Deps: ${deps}`;
          }
          return "";
        }
        case "go": {
          const modRaw = await fs.readFile(path.join(this.rootPath, "go.mod"), "utf-8");
          const modMatch = modRaw.match(/module\s+(\S+)/);
          return `Module: ${modMatch?.[1] || "unknown"}`;
        }
        case "rust": {
          const cargoRaw = await fs.readFile(path.join(this.rootPath, "Cargo.toml"), "utf-8");
          const nameMatch = cargoRaw.match(/name\s*=\s*"(\S+)"/);
          return `Crate: ${nameMatch?.[1] || "unknown"}`;
        }
        default:
          return "";
      }
    } catch {
      // 配置文件缺失或解析失败时静默返回空串，不影响整体项目画像的构建。
      return "";
    }
  }

  private async fileExists(p: string): Promise<boolean> {
    try {
      await fs.access(p);
      return true;
    } catch {
      return false;
    }
  }

  /**
   * 加载项目自定义规则文件（.moforgerc / .cursorrules / .aitoolrc 等），注入到 System Prompt。
   * 返回原始规则文本（保持现有行为兼容）。
   */
  async loadProjectRules(): Promise<string | null> {
    const ruleFiles = [".moforgerc", ".mofangrc", ".cursorrules", ".aitoolrc", ".aitoolrules"];
    // 按数组顺序优先返回首个「存在且非空」的规则文件（.moforgerc 为新品牌规则文件，最前优先；其余为旧名/第三方名兼容回退）。
    for (const file of ruleFiles) {
      try {
        const content = await fs.readFile(path.join(this.rootPath, file), "utf-8");
        if (content.trim()) return content.trim();
      } catch {
        /* file not found */
      }
    }
    return null;
  }

  /**
   * 解析 .moforgerc 结构化配置（含 Behavior + Security + Settings）。
   * 行为规则部分作为 system prompt 注入，安全规则交给 SecurityManager。
   */
  async loadMofangrc(): Promise<MofangrcConfig | null> {
    const ruleFiles = [".moforgerc", ".mofangrc", ".cursorrules", ".aitoolrc", ".aitoolrules"];
    // 与 loadProjectRules 的区别：本方法把首个可读到的规则文件交给 parseMofangrc 解析为结构化配置
    // （behavior / security / settings 三段），供 SecurityManager 等消费；而 loadProjectRules 只返回原始全文。
    for (const file of ruleFiles) {
      try {
        const content = await fs.readFile(path.join(this.rootPath, file), "utf-8");
        return parseMofangrc(content);
      } catch {
        /* file not found */
      }
    }
    return null;
  }

  /**
   * 列出当前项目规则文件的存在状态
   */
  async listRuleFiles(): Promise<{ fileName: string; exists: boolean; size: number }[]> {
    const ruleFiles = [".moforgerc", ".mofangrc", ".cursorrules", ".aitoolrc", ".aitoolrules"];
    const results: { fileName: string; exists: boolean; size: number }[] = [];
    for (const file of ruleFiles) {
      try {
        const stat = await fs.stat(path.join(this.rootPath, file));
        results.push({ fileName: file, exists: true, size: stat.size });
      } catch {
        results.push({ fileName: file, exists: false, size: 0 });
      }
    }
    return results;
  }

  /**
   * 搜索相关文件（基于关键词匹配文件路径和名称）
   */
  async findRelevantFiles(query: string, _maxTokens: number): Promise<FileContext[]> {
    // 懒加载：文件索引首次使用时才全量构建（buildIndex），之后复用内存缓存，避免无谓的磁盘遍历。
    if (this.fileIndex.size === 0) {
      await this.buildIndex();
    }

    const results: FileContext[] = [];
    const keywords = query.toLowerCase().split(/\s+/).filter(Boolean);

    for (const [filePath, content] of this.fileIndex) {
      // 早停：已收集到 10 个候选即停止遍历，控制检索耗时（最终还会截到 5 个）。
      if (results.length >= 10) break;
      let relevance = 0;
      const lower = filePath.toLowerCase();
      for (const kw of keywords) {
        // 路径/文件名命中关键词：累加较小权重（0.3）——路径相关度弱于内容命中。
        if (lower.includes(kw)) relevance += 0.3;
      }
      // 文件内容整体命中原始 query：权重更高（0.5）——内容匹配被视为更强信号。
      if (content.toLowerCase().includes(query.toLowerCase())) relevance += 0.5;
      if (relevance > 0) {
        // 截断单文件内容到前 2000 字符、relevance 封顶 1，避免长文件撑爆上下文；tokens 用字符数/3 粗估。
        results.push({
          path: filePath,
          content: content.substring(0, 2000),
          relevance: Math.min(relevance, 1),
          tokens: Math.ceil(content.length / 3),
        });
      }
    }

    // 按相关度降序，最终只保留最相关的 5 个文件作为上下文返回。
    return results.sort((a, b) => b.relevance - a.relevance).slice(0, 5);
  }

  /**
   * 构建文件索引（排除 .gitignore 规则 + node_modules/.git/dist/target 等）
   */
  private async buildIndex(): Promise<void> {
    await this.loadGitignore();
    // 默认硬排除：依赖目录、构建产物、版本控制与虚拟环境等「非源码/体积大」的目录，避免索引膨胀。
    const exclude = new Set([
      "node_modules",
      ".git",
      "dist",
      "target",
      "build",
      ".next",
      "coverage",
      "__pycache__",
      ".venv",
      "vendor",
    ]);
    await this.walkDir(this.rootPath, exclude);
  }

  /**
   * 加载并解析 .gitignore 文件
   */
  private async loadGitignore(): Promise<void> {
    try {
      const raw = await fs.readFile(path.join(this.rootPath, ".gitignore"), "utf-8");
      this.gitignorePatterns = raw
        .split("\n")
        .map((l) => l.trim())
        .filter((l) => l && !l.startsWith("#"))
        .map((p) => p.replace(/\/+$/, "")); // 去掉结尾斜杠，统一为「目录或模式名」形式，便于后续匹配
    } catch {
      this.gitignorePatterns = [];
    }
  }

  /**
   * 检查路径是否匹配 .gitignore 规则
   */
  /**
   * 检查路径是否匹配 .gitignore 规则。
   * gitignore 模式语义（按四类分别处理）：
   *  - 以 `/` 开头：仅匹配相对仓库根（如 `/build` 只忽略根目录 build）；
   *  - 以 `/` 结尾：匹配目录（无论深度）；
   *  - 含 `*`：转成正则，同时匹配路径整体与末级文件名；
   *  - 普通名：匹配任意深度的同名文件/目录。
   */
  private matchesGitignore(relativePath: string): boolean {
    for (const pattern of this.gitignorePatterns) {
      if (pattern.startsWith("/")) {
        if (relativePath === pattern.slice(1) || relativePath.startsWith(pattern.slice(1) + "/"))
          return true;
      } else if (pattern.endsWith("/")) {
        if (
          relativePath === pattern.slice(0, -1) ||
          relativePath.startsWith(pattern.slice(0, -1) + "/")
        )
          return true;
      } else if (pattern.includes("*")) {
        const regex = new RegExp("^" + pattern.replace(/\./g, "\\.").replace(/\*/g, ".*") + "$");
        if (regex.test(relativePath) || regex.test(relativePath.split("/").pop() || ""))
          return true;
      } else {
        if (
          relativePath === pattern ||
          relativePath.startsWith(pattern + "/") ||
          relativePath.endsWith("/" + pattern)
        )
          return true;
      }
    }
    return false;
  }

  private async walkDir(dir: string, exclude: Set<string>): Promise<void> {
    try {
      const entries = await fs.readdir(dir, { withFileTypes: true });
      for (const entry of entries) {
        if (entry.name.startsWith(".") || exclude.has(entry.name)) continue;
        const fullPath = path.join(dir, entry.name);
        const relative = path.relative(this.rootPath, fullPath);
        // 命中 .gitignore 规则的文件/目录直接跳过，不纳入索引。
        if (this.matchesGitignore(relative)) continue;
        if (entry.isDirectory()) {
          // 目录：递归下钻继续遍历（已通过 exclude 与 gitignore 过滤）。
          await this.walkDir(fullPath, exclude);
        } else if (
          entry.isFile() &&
          /\.(ts|js|java|py|go|rs|vue|jsx|tsx|json|xml|yaml|yml|md|css|html|toml|gradle|kts)$/i.test(
            entry.name,
          )
        ) {
          // 仅索引白名单内的源码/配置扩展名，二进制与无关文件被忽略。
          try {
            const content = await fs.readFile(fullPath, "utf-8");
            this.fileIndex.set(relative, content);
          } catch {
            /* skip unreadable files */
          }
        }
      }
    } catch {
      /* skip inaccessible dirs */
    }
  }
}
