/**
 * project-context.ts - 项目上下文管理
 *
 * 探测当前工作区的技术栈类型（node/java/python/go/...），
 * 解析项目规则文件（.aitoolrc / .cursorrules），
 * 并构建可供模型检索的本地文件索引。
 */

import { promises as fs } from 'fs';
import path from 'path';
import type { ProjectInfo, FileContext } from '../index';

/**
 * .aitoolrc 结构化配置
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
export interface AitoolrcConfig {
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
function parseAitoolrc(content: string): AitoolrcConfig {
  const lines = content.split('\n');
  let currentSection = 'behavior';
  const sections: Record<string, string[]> = { behavior: [] };

  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed.startsWith('# ')) {
      const sectionName = trimmed.replace(/^#\s+/, '').toLowerCase();
      if (['behavior', 'behavior rules', 'security', 'security rules', 'settings'].includes(sectionName)) {
        currentSection = sectionName.startsWith('behavior') ? 'behavior'
          : sectionName.startsWith('security') ? 'security' : 'settings';
        sections[currentSection] = sections[currentSection] || [];
        continue;
      }
    }
    (sections[currentSection] ??= []).push(line);
  }

  const behavior = sections.behavior.filter(l => !l.trimStart().startsWith('#')).join('\n').trim();

  const config: AitoolrcConfig = { behavior };

  const securityLines = (sections.security || []).join('\n');
  const allowedCommands = securityLines.match(/allowed_commands\s*:\s*(.+)/i);
  if (allowedCommands) {
    config.allowedCommands = allowedCommands[1].split(',').map(s => s.trim()).filter(Boolean);
  }
  const allowedPaths = securityLines.match(/allowed_paths\s*:\s*(.+)/i);
  if (allowedPaths) {
    config.allowedPaths = allowedPaths[1].split(',').map(s => s.trim()).filter(Boolean);
  }

  const settingsLines = (sections.settings || []).join('\n');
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
const PROJECT_MARKERS: Record<string, string> = {
  'package.json': 'node',
  'pom.xml': 'java',
  'build.gradle': 'java',
  'build.gradle.kts': 'java',
  'requirements.txt': 'python',
  'pyproject.toml': 'python',
  'setup.py': 'python',
  'go.mod': 'go',
  'Cargo.toml': 'rust',
  'Cargo.lock': 'rust',
  'composer.json': 'php',
  'Gemfile': 'ruby',
  '*.csproj': 'dotnet',
  '*.sln': 'dotnet',
};

/**
 * 项目上下文管理器 — 探测项目类型、读取规则、构建文件索引。
 *
 * 典型流程：detectProject() 识别语言与依赖；
 * loadAitoolrc()/loadProjectRules() 读取行为与安全规则；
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
    if (this.projectInfo) return this.projectInfo;

    const files = await this.listTopLevelFiles();
    let projectType: ProjectInfo['type'] = 'unknown';
    const configFiles: string[] = [];

    for (const [marker, type] of Object.entries(PROJECT_MARKERS)) {
      const isGlob = marker.includes('*');
      const found = isGlob
        ? files.some((f) => f.endsWith(marker.replace('*', '')))
        : files.includes(marker);
      if (found) {
        projectType = type as ProjectInfo['type'];
        configFiles.push(marker);
      }
    }

    const name = path.basename(this.rootPath);
    this.projectInfo = { type: projectType, name, rootPath: this.rootPath, configFiles, structSummary: '' };

    if (projectType !== 'unknown') {
      this.projectInfo.structSummary = await this.buildSummary(projectType);
    }

    return this.projectInfo;
  }

  private async listTopLevelFiles(): Promise<string[]> {
    try {
      const entries = await fs.readdir(this.rootPath);
      return entries.filter((e) => !e.startsWith('.') && !e.startsWith('node_modules'));
    } catch {
      return [];
    }
  }

  private async buildSummary(type: ProjectInfo['type']): Promise<string> {
    try {
      const entries = await fs.readdir(this.rootPath, { withFileTypes: true });
      const dirs = entries.filter((e) => e.isDirectory() && !e.name.startsWith('.') && e.name !== 'node_modules' && e.name !== 'target').map((e) => e.name);
      const topFiles = entries.filter((e) => e.isFile() && !e.name.startsWith('.')).map((e) => e.name);
      const configSummary = await this.readConfigSummary(type);
      return `Type: ${type}, Dirs: ${dirs.slice(0, 8).join(', ')}, Files: ${topFiles.slice(0, 8).join(', ')}${configSummary ? '\nConfig: ' + configSummary : ''}`;
    } catch {
      return `Type: ${type}`;
    }
  }

  /**
   * 深度读取项目配置文件，提取依赖、脚本、框架等关键信息。
   */
  private async readConfigSummary(type: string): Promise<string> {
    try {
      switch (type) {
        case 'node': {
          const pkgRaw = await fs.readFile(path.join(this.rootPath, 'package.json'), 'utf-8');
          const pkg = JSON.parse(pkgRaw);
          const deps = { ...pkg.dependencies, ...pkg.devDependencies };
          const depNames = Object.keys(deps).slice(0, 20).join(', ');
          const scripts = Object.keys(pkg.scripts || {}).slice(0, 10).join(', ');
          return `Name: ${pkg.name || 'unknown'}, Deps: ${depNames}${scripts ? ', Scripts: ' + scripts : ''}`;
        }
        case 'java': {
          const pomPath = path.join(this.rootPath, 'pom.xml');
          const pomRaw = await fs.readFile(pomPath, 'utf-8');
          const artifactMatch = pomRaw.match(/<artifactId>(\S+)<\/artifactId>/);
          const deps = [...pomRaw.matchAll(/<groupId>(\S+)<\/groupId>/g)].map(m => m[1]).slice(0, 10).join(', ');
          return `Artifact: ${artifactMatch?.[1] || 'unknown'}, Groups: ${deps}`;
        }
        case 'python': {
          const reqPath = path.join(this.rootPath, 'requirements.txt');
          if (await this.fileExists(reqPath)) {
            const deps = (await fs.readFile(reqPath, 'utf-8')).split('\n').filter(l => l.trim() && !l.startsWith('#')).slice(0, 15).join(', ');
            return `Deps: ${deps}`;
          }
          return '';
        }
        case 'go': {
          const modRaw = await fs.readFile(path.join(this.rootPath, 'go.mod'), 'utf-8');
          const modMatch = modRaw.match(/module\s+(\S+)/);
          return `Module: ${modMatch?.[1] || 'unknown'}`;
        }
        case 'rust': {
          const cargoRaw = await fs.readFile(path.join(this.rootPath, 'Cargo.toml'), 'utf-8');
          const nameMatch = cargoRaw.match(/name\s*=\s*"(\S+)"/);
          return `Crate: ${nameMatch?.[1] || 'unknown'}`;
        }
        default:
          return '';
      }
    } catch {
      return '';
    }
  }

  private async fileExists(p: string): Promise<boolean> {
    try { await fs.access(p); return true; } catch { return false; }
  }

  /**
   * 加载项目自定义规则文件（.cursorrules / .aitoolrc），注入到 System Prompt。
   * 返回原始规则文本（保持现有行为兼容）。
   */
  async loadProjectRules(): Promise<string | null> {
    const ruleFiles = ['.cursorrules', '.aitoolrc', '.aitoolrules'];
    for (const file of ruleFiles) {
      try {
        const content = await fs.readFile(path.join(this.rootPath, file), 'utf-8');
        if (content.trim()) return content.trim();
      } catch { /* file not found */ }
    }
    return null;
  }

  /**
   * 解析 .aitoolrc 结构化配置（含 Behavior + Security + Settings）。
   * 行为规则部分作为 system prompt 注入，安全规则交给 SecurityManager。
   */
  async loadAitoolrc(): Promise<AitoolrcConfig | null> {
    const ruleFiles = ['.cursorrules', '.aitoolrc', '.aitoolrules'];
    for (const file of ruleFiles) {
      try {
        const content = await fs.readFile(path.join(this.rootPath, file), 'utf-8');
        return parseAitoolrc(content);
      } catch { /* file not found */ }
    }
    return null;
  }

  /**
   * 列出当前项目规则文件的存在状态
   */
  async listRuleFiles(): Promise<{ fileName: string; exists: boolean; size: number }[]> {
    const ruleFiles = ['.cursorrules', '.aitoolrc', '.aitoolrules'];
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
    if (this.fileIndex.size === 0) {
      await this.buildIndex();
    }

    const results: FileContext[] = [];
    const keywords = query.toLowerCase().split(/\s+/).filter(Boolean);

    for (const [filePath, content] of this.fileIndex) {
      if (results.length >= 10) break;
      let relevance = 0;
      const lower = filePath.toLowerCase();
      for (const kw of keywords) {
        // 路径/文件名命中关键词：累加较小权重
        if (lower.includes(kw)) relevance += 0.3;
      }
      // 文件内容整体命中原始 query：权重更高
      if (content.toLowerCase().includes(query.toLowerCase())) relevance += 0.5;
      if (relevance > 0) {
        results.push({ path: filePath, content: content.substring(0, 2000), relevance: Math.min(relevance, 1), tokens: Math.ceil(content.length / 3) });
      }
    }

    return results.sort((a, b) => b.relevance - a.relevance).slice(0, 5);
  }

  /**
   * 构建文件索引（排除 .gitignore 规则 + node_modules/.git/dist/target 等）
   */
  private async buildIndex(): Promise<void> {
    await this.loadGitignore();
    const exclude = new Set(['node_modules', '.git', 'dist', 'target', 'build', '.next', 'coverage', '__pycache__', '.venv', 'vendor']);
    await this.walkDir(this.rootPath, exclude);
  }

  /**
   * 加载并解析 .gitignore 文件
   */
  private async loadGitignore(): Promise<void> {
    try {
      const raw = await fs.readFile(path.join(this.rootPath, '.gitignore'), 'utf-8');
      this.gitignorePatterns = raw
        .split('\n')
        .map((l) => l.trim())
        .filter((l) => l && !l.startsWith('#'))
        .map((p) => p.replace(/\/+$/, '')); // strip trailing slashes
    } catch {
      this.gitignorePatterns = [];
    }
  }

  /**
   * 检查路径是否匹配 .gitignore 规则
   */
  private matchesGitignore(relativePath: string): boolean {
    for (const pattern of this.gitignorePatterns) {
      if (pattern.startsWith('/')) {
        if (relativePath === pattern.slice(1) || relativePath.startsWith(pattern.slice(1) + '/')) return true;
      } else if (pattern.endsWith('/')) {
        if (relativePath === pattern.slice(0, -1) || relativePath.startsWith(pattern.slice(0, -1) + '/')) return true;
      } else if (pattern.includes('*')) {
        const regex = new RegExp('^' + pattern.replace(/\./g, '\\.').replace(/\*/g, '.*') + '$');
        if (regex.test(relativePath) || regex.test(relativePath.split('/').pop() || '')) return true;
      } else {
        if (relativePath === pattern || relativePath.startsWith(pattern + '/') || relativePath.endsWith('/' + pattern)) return true;
      }
    }
    return false;
  }

  private async walkDir(dir: string, exclude: Set<string>): Promise<void> {
    try {
      const entries = await fs.readdir(dir, { withFileTypes: true });
      for (const entry of entries) {
        if (entry.name.startsWith('.') || exclude.has(entry.name)) continue;
        const fullPath = path.join(dir, entry.name);
        const relative = path.relative(this.rootPath, fullPath);
        if (this.matchesGitignore(relative)) continue;
        if (entry.isDirectory()) {
          await this.walkDir(fullPath, exclude);
        } else if (entry.isFile() && /\.(ts|js|java|py|go|rs|vue|jsx|tsx|json|xml|yaml|yml|md|css|html|toml|gradle|kts)$/i.test(entry.name)) {
          try {
            const content = await fs.readFile(fullPath, 'utf-8');
            this.fileIndex.set(relative, content);
          } catch { /* skip unreadable files */ }
        }
      }
    } catch { /* skip inaccessible dirs */ }
  }
}
