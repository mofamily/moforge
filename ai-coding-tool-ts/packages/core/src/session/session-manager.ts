/**
 * SQLite 会话持久化管理器
 *
 * 用 SQLite 数据库替代 JSON 文件存储对话历史。
 * 数据库文件位于 ~/.ai-coding-tool/sessions.db
 *
 * 设计理由：
 * - SQLite 支持结构化查询（按时间/项目/关键词搜索历史）
 * - WAL 模式支持并发读写
 * - 单文件存储，无需额外服务
 * - better-sqlite3 同步 API，性能优异
 *
 * 参考：Design Doc 数据模型 (design.md:429-465)
 */

import Database from 'better-sqlite3';
import { writeFileSync, readFileSync } from 'fs';
import path from 'path';
import os from 'os';
import { randomUUID } from 'crypto';
import type { Message } from '../index';

const DB_PATH = path.join(os.homedir(), '.ai-coding-tool', 'sessions.db');

/**
 * 会话元数据（不含完整消息）
 */
export interface SessionMeta {
  id: string;
  name: string;
  projectPath: string;
  model: string;
  createdAt: string;
  updatedAt: string;
  messageCount: number;
}

/**
 * SQLite 会话管理器
 *
 * 数据库表结构：
 * - conversations: 会话元数据
 * - messages: 对话消息，外键关联到 conversations
 */
export class SessionManager {
  private db: Database.Database;

  constructor(dbPath?: string) {
    this.db = new Database(dbPath ?? DB_PATH);
    this.db.pragma('journal_mode = WAL');
    this.db.pragma('foreign_keys = ON');
    this.initSchema();
  }

  /**
   * 创建数据库表结构
   */
  private initSchema(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS conversations (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        project_path TEXT NOT NULL DEFAULT '',
        model TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS messages (
        id TEXT PRIMARY KEY,
        conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
        role TEXT NOT NULL,
        content TEXT NOT NULL DEFAULT '',
        tool_calls TEXT,
        tokens INTEGER DEFAULT 0,
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_messages_conv ON messages(conversation_id, created_at);
    `);
  }

  /**
   * 列出所有会话（按更新时间倒序）
   */
  listSessions(): SessionMeta[] {
    const rows = this.db.prepare(`
      SELECT c.*, COUNT(m.id) as message_count
      FROM conversations c
      LEFT JOIN messages m ON m.conversation_id = c.id
      GROUP BY c.id
      ORDER BY c.updated_at DESC
    `).all() as Array<{
      id: string; name: string; project_path: string; model: string;
      created_at: string; updated_at: string; message_count: number;
    }>;

    return rows.map(r => ({
      id: r.id,
      name: r.name,
      projectPath: r.project_path,
      model: r.model,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
      messageCount: r.message_count,
    }));
  }

  /**
   * 保存会话（创建或更新）
   *
   * 使用 INSERT OR REPLACE 策略：
   * - 已存在的会话：更新元数据和消息（先删旧消息再插入）
   * - 新会话：同时插入元数据和消息
   */
  saveSession(
    id: string,
    name: string,
    messages: Message[],
    projectPath?: string,
    model?: string,
  ): void {
    const now = new Date().toISOString();

    const upsertConv = this.db.transaction(() => {
      const existing = this.db.prepare(
        'SELECT created_at FROM conversations WHERE id = ?',
      ).get(id) as { created_at: string } | undefined;

      const createdAt = existing?.created_at ?? now;

      this.db.prepare(`
        INSERT OR REPLACE INTO conversations (id, name, project_path, model, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?)
      `).run(id, name, projectPath ?? '', model ?? '', createdAt, now);

      // 删除旧消息并重新插入
      this.db.prepare('DELETE FROM messages WHERE conversation_id = ?').run(id);

      const insertMsg = this.db.prepare(`
        INSERT INTO messages (id, conversation_id, role, content, tool_calls, tokens, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `);

      for (const m of messages) {
        const msgId = (m as unknown as Record<string, unknown>).id as string ?? randomUUID();
        insertMsg.run(
          msgId,
          id,
          m.role,
          typeof m.content === 'string' ? m.content : JSON.stringify(m.content),
          m.tool_calls ? JSON.stringify(m.tool_calls) : null,
          Math.ceil((typeof m.content === 'string' ? m.content.length : JSON.stringify(m.content || '').length) / 3.5),
          now,
        );
      }
    });

    upsertConv();
  }

  /**
   * 加载会话的所有消息
   */
  loadSession(id: string): Message[] {
    const rows = this.db.prepare(`
      SELECT role, content, tool_calls, tokens, created_at
      FROM messages
      WHERE conversation_id = ?
      ORDER BY created_at ASC
    `).all(id) as Array<{
      role: string; content: string; tool_calls: string | null;
      tokens: number; created_at: string;
    }>;

    return rows.map((r, i) => ({
      role: r.role as Message['role'],
      content: r.content,
      tool_calls: r.tool_calls ? JSON.parse(r.tool_calls) : undefined,
    }));
  }

  /**
   * 删除会话及其所有消息
   */
  deleteSession(id: string): boolean {
    const result = this.db.prepare('DELETE FROM conversations WHERE id = ?').run(id);
    return result.changes > 0;
  }

  /**
   * 导出会话为 JSON 文件
   *
   * 保持与旧版 JSON 存储格式兼容，
   * 以便其他工具或跨版本导入。
   */
  exportSession(id: string, exportPath: string): boolean {
    try {
      const conv = this.db.prepare(
        'SELECT * FROM conversations WHERE id = ?',
      ).get(id) as Record<string, unknown> | undefined;

      if (!conv) return false;

      const messages = this.loadSession(id);
      const data = {
        id: conv.id,
        name: conv.name,
        createdAt: conv.created_at,
        updatedAt: conv.updated_at,
        messages,
        messageCount: messages.length,
      };

      writeFileSync(exportPath, JSON.stringify(data, null, 2), 'utf-8');
      return true;
    } catch {
      return false;
    }
  }

  /**
   * 从 JSON 文件导入会话
   *
   * 支持导入旧版 JSON 格式的会话文件。
   */
  importSession(filePath: string): string | null {
    try {
      const raw = readFileSync(filePath, 'utf-8');
      const data = JSON.parse(raw) as {
        id?: string; name?: string; messages?: Message[];
        projectPath?: string; model?: string;
      };

      const id = data.id ?? `import-${Date.now()}`;
      const name = data.name ?? 'Imported Session';
      const messages = data.messages ?? [];
      const projectPath = data.projectPath ?? '';
      const model = data.model ?? '';

      this.saveSession(id, name, messages, projectPath, model);
      return id;
    } catch {
      return null;
    }
  }

  /**
   * 生成新会话 ID
   *
   * 格式：YYYYMMDD-HHMMSS-随机6位
   */
  generateId(): string {
    const now = new Date();
    const date = now.toISOString().slice(0, 10).replace(/-/g, '');
    const time = now.toTimeString().slice(0, 8).replace(/:/g, '');
    return `${date}-${time}-${Math.random().toString(36).slice(2, 8)}`;
  }

  /**
   * 获取会话元数据
   */
  getSessionMeta(id: string): SessionMeta | null {
    const row = this.db.prepare(`
      SELECT c.*, COUNT(m.id) as message_count
      FROM conversations c
      LEFT JOIN messages m ON m.conversation_id = c.id
      WHERE c.id = ?
      GROUP BY c.id
    `).get(id) as {
      id: string; name: string; project_path: string; model: string;
      created_at: string; updated_at: string; message_count: number;
    } | undefined;

    if (!row) return null;

    return {
      id: row.id,
      name: row.name,
      projectPath: row.project_path,
      model: row.model,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      messageCount: row.message_count,
    };
  }

  /**
   * 关闭数据库连接
   */
  close(): void {
    this.db.close();
  }
}

/**
 * 全局单例（懒加载）
 */
let _sessionManager: SessionManager | null = null;

export function getSessionManager(): SessionManager {
  if (!_sessionManager) {
    const dir = path.dirname(DB_PATH);
    try {
      const { mkdirSync, existsSync } = require('fs');
      if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
    } catch { /* ignore */ }
    _sessionManager = new SessionManager();
  }
  return _sessionManager;
}
