import { promises as fs } from 'fs';
import path from 'path';
import os from 'os';
import type { Message } from '../index';

const SESSION_DIR = path.join(os.homedir(), '.ai-coding-tool', 'sessions');

export interface SessionMeta {
  id: string;
  name: string;
  createdAt: string;
  updatedAt: string;
  messageCount: number;
}

interface SessionData {
  id: string;
  name: string;
  createdAt: string;
  updatedAt: string;
  messages: Message[];
  messageCount?: number;
}

export class SessionManager {
  /**
   * 列出所有会话
   */
  async listSessions(): Promise<SessionMeta[]> {
    try {
      await fs.mkdir(SESSION_DIR, { recursive: true });
      const files = await fs.readdir(SESSION_DIR);
      const sessions: SessionMeta[] = [];
      for (const file of files) {
        if (!file.endsWith('.json')) continue;
        try {
          const raw = await fs.readFile(path.join(SESSION_DIR, file), 'utf-8');
          const data = JSON.parse(raw) as SessionData;
          sessions.push({
            id: data.id,
            name: data.name,
            createdAt: data.createdAt,
            updatedAt: data.updatedAt,
            messageCount: data.messages?.length || 0,
          });
        } catch { /* skip corrupt files */ }
      }
      return sessions.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    } catch {
      return [];
    }
  }

  /**
   * 保存会话（创建或更新）
   */
  async saveSession(id: string, name: string, messages: Message[]): Promise<void> {
    await fs.mkdir(SESSION_DIR, { recursive: true });
    const now = new Date().toISOString();
    let data: SessionData;
    try {
      const raw = await fs.readFile(this.sessionPath(id), 'utf-8');
      data = JSON.parse(raw) as SessionData;
      data.updatedAt = now;
      data.messages = messages;
      data.messageCount = messages.length;
    } catch {
      data = { id, name, createdAt: now, updatedAt: now, messages };
    }
    await fs.writeFile(this.sessionPath(id), JSON.stringify(data, null, 2), 'utf-8');
  }

  /**
   * 加载会话
   */
  async loadSession(id: string): Promise<Message[]> {
    try {
      const raw = await fs.readFile(this.sessionPath(id), 'utf-8');
      const data = JSON.parse(raw) as SessionData;
      return data.messages || [];
    } catch {
      return [];
    }
  }

  /**
   * 删除会话
   */
  async deleteSession(id: string): Promise<boolean> {
    try {
      await fs.unlink(this.sessionPath(id));
      return true;
    } catch {
      return false;
    }
  }

  /**
   * 导出会话为 JSON
   */
  async exportSession(id: string, exportPath: string): Promise<boolean> {
    try {
      const raw = await fs.readFile(this.sessionPath(id), 'utf-8');
      await fs.writeFile(exportPath, raw, 'utf-8');
      return true;
    } catch {
      return false;
    }
  }

  /**
   * 导入会话从 JSON 文件
   */
  async importSession(filePath: string): Promise<string | null> {
    try {
      const raw = await fs.readFile(filePath, 'utf-8');
      const data = JSON.parse(raw) as SessionData;
      if (!data.id) data.id = `import-${Date.now()}`;
      await fs.mkdir(SESSION_DIR, { recursive: true });
      await fs.writeFile(this.sessionPath(data.id), JSON.stringify(data, null, 2), 'utf-8');
      return data.id;
    } catch {
      return null;
    }
  }

  /**
   * 生成新会话 ID
   */
  generateId(): string {
    const now = new Date();
    const date = now.toISOString().slice(0, 10).replace(/-/g, '');
    const time = now.toTimeString().slice(0, 8).replace(/:/g, '');
    return `${date}-${time}-${Math.random().toString(36).slice(2, 8)}`;
  }

  private sessionPath(id: string): string {
    return path.join(SESSION_DIR, `${id}.json`);
  }
}

export const sessionManager = new SessionManager();
