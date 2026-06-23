import { promises as fs } from 'fs';
import path from 'path';
import type { ProjectInfo, FileContext } from '../index';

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
};

export class ProjectContextManager {
  private rootPath: string;
  private projectInfo: ProjectInfo | null = null;
  private fileIndex: Map<string, string> = new Map();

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
      if (files.includes(marker)) {
        projectType = type as ProjectInfo['type'];
        configFiles.push(marker);
      }
    }

    const name = path.basename(this.rootPath);
    this.projectInfo = { type: projectType, name, rootPath: this.rootPath, configFiles, structSummary: '' };

    // Build a brief structural summary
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
      return `Type: ${type}, Dirs: ${dirs.slice(0, 8).join(', ')}, Files: ${topFiles.slice(0, 8).join(', ')}`;
    } catch {
      return `Type: ${type}`;
    }
  }

  /**
   * 搜索相关文件（基于关键词匹配文件路径和名称）
   */
  async findRelevantFiles(query: string, maxTokens: number): Promise<FileContext[]> {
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
        if (lower.includes(kw)) relevance += 0.3;
      }
      if (content.toLowerCase().includes(query.toLowerCase())) relevance += 0.5;
      if (relevance > 0) {
        results.push({ path: filePath, content: content.substring(0, 2000), relevance: Math.min(relevance, 1), tokens: Math.ceil(content.length / 3) });
      }
    }

    return results.sort((a, b) => b.relevance - a.relevance).slice(0, 5);
  }

  /**
   * 构建文件索引（排除 node_modules, .git, dist, target 等）
   */
  private async buildIndex(): Promise<void> {
    const exclude = new Set(['node_modules', '.git', 'dist', 'target', 'build', '.next', 'coverage']);
    await this.walkDir(this.rootPath, exclude);
  }

  private async walkDir(dir: string, exclude: Set<string>): Promise<void> {
    try {
      const entries = await fs.readdir(dir, { withFileTypes: true });
      for (const entry of entries) {
        if (entry.name.startsWith('.') || exclude.has(entry.name)) continue;
        const fullPath = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          await this.walkDir(fullPath, exclude);
        } else if (entry.isFile() && /\.(ts|js|java|py|go|rs|vue|jsx|tsx|json|xml|yaml|yml|md|css|html)$/i.test(entry.name)) {
          try {
            const content = await fs.readFile(fullPath, 'utf-8');
            this.fileIndex.set(path.relative(this.rootPath, fullPath), content);
          } catch { /* skip unreadable files */ }
        }
      }
    } catch { /* skip inaccessible dirs */ }
  }
}
