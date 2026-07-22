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
 * 规范化工作区路径，用于"同一目录"归一比较。
 *
 * 处理三类差异，使 `C:\Proj\`、`c:/Proj`、`C:/Proj` 归一为同一 key：
 * - 反斜杠统一为正斜杠；
 * - 去除结尾多余斜杠；
 * - Windows 盘符统一小写。
 *
 * 注：刻意不使用 path.resolve（避免受进程 cwd 影响），仅做确定性字符串归一，
 * 保证跨端/跨调用比较结果稳定。
 *
 * @param p 原始路径
 * @returns 归一化后的路径（空输入返回空串）
 */
export function normalizeProjectPath(p: string): string {
  if (!p) return '';
  let s = p.trim().replace(/\\/g, '/');
  s = s.replace(/\/+$/, '');
  s = s.replace(/^([a-zA-Z]):\//, (_m, d) => `${d.toLowerCase()}:/`);
  return s;
}

/**
 * 会话元数据（不含完整消息）
 */
export interface SessionMeta {
  /** 会话唯一 ID */
  id: string;
  /** 会话显示名称 */
  name: string;
  /** 关联的项目（工作区）路径 */
  projectPath: string;
  /** 该会话使用的模型标识 */
  model: string;
  /** 创建时间（ISO 字符串） */
  createdAt: string;
  /** 最近更新时间（ISO 字符串） */
  updatedAt: string;
  /** 消息条数（仅统计 user 轮） */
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
  /** better-sqlite3 数据库连接（同步 API） */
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
        tool_results TEXT,
        plan_id TEXT,
        tokens INTEGER DEFAULT 0,
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_messages_conv ON messages(conversation_id, created_at);
      CREATE INDEX IF NOT EXISTS idx_messages_plan ON messages(plan_id);
    `);

    // 迁移旧表：增加 tool_results 列（SQLite 不支持 IF NOT EXISTS，用 try-catch）
    try {
      this.db.exec(`ALTER TABLE messages ADD COLUMN tool_results TEXT`);
    } catch { /* 列已存在 */ }

    // 迁移旧表：增加 plan_id 列（软关联到 task_plans.id，可空；用于回放时联动"某条回复由哪个 Plan 产出"）
    try {
      this.db.exec(`ALTER TABLE messages ADD COLUMN plan_id TEXT`);
    } catch { /* 列已存在 */ }
    // 旧库可能缺该索引，补建（幂等）
    try {
      this.db.exec(`CREATE INDEX IF NOT EXISTS idx_messages_plan ON messages(plan_id)`);
    } catch { /* ignore */ }

    // Task execution tables
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS task_plans (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
        user_message TEXT NOT NULL,
        goal TEXT NOT NULL DEFAULT '',
        scope TEXT NOT NULL DEFAULT '',
        constraints_json TEXT NOT NULL DEFAULT '[]',
        steps_count INTEGER NOT NULL DEFAULT 0,
        status TEXT NOT NULL DEFAULT 'pending'
          CHECK (status IN ('pending','running','completed','failed','cancelled','paused')),
        current_step_index INTEGER NOT NULL DEFAULT 0,
        total_complexity INTEGER,
        estimated_duration TEXT,
        started_at TEXT,
        completed_at TEXT,
        planner_thinking TEXT NOT NULL DEFAULT '',
        summary_text TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_task_plans_session
        ON task_plans(session_id, created_at);

      CREATE TABLE IF NOT EXISTS task_steps (
        id TEXT PRIMARY KEY,
        plan_id TEXT NOT NULL REFERENCES task_plans(id) ON DELETE CASCADE,
        parent_step_id TEXT,
        depth INTEGER NOT NULL DEFAULT 0,
        path TEXT NOT NULL DEFAULT '',
        step_index INTEGER NOT NULL,
        title TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'pending'
          CHECK (status IN ('pending','running','completed','failed','skipped')),
        safety TEXT NOT NULL DEFAULT 'safe'
          CHECK (safety IN ('safe','risky','dangerous')),
        complexity TEXT NOT NULL DEFAULT 'simple'
          CHECK (complexity IN ('simple','moderate','complex')),
        dependencies_json TEXT NOT NULL DEFAULT '[]',
        tool_calls_json TEXT NOT NULL DEFAULT '[]',
        result_summary TEXT NOT NULL DEFAULT '',
        error_message TEXT,
        started_at TEXT,
        completed_at TEXT,
        thinking TEXT NOT NULL DEFAULT '',
        requires_confirm INTEGER NOT NULL DEFAULT 0,
        confirm_status TEXT NOT NULL DEFAULT '',
        confirm_message TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_task_steps_plan
        ON task_steps(plan_id, step_index);

      CREATE TABLE IF NOT EXISTS task_tool_calls (
        id TEXT PRIMARY KEY,
        step_id TEXT NOT NULL REFERENCES task_steps(id) ON DELETE CASCADE,
        plan_id TEXT NOT NULL REFERENCES task_plans(id) ON DELETE CASCADE,
        tool_name TEXT NOT NULL,
        request_json TEXT NOT NULL DEFAULT '{}',
        response_json TEXT NOT NULL DEFAULT '{}',
        status TEXT NOT NULL DEFAULT 'success'
          CHECK (status IN ('success','error','timeout')),
        duration_ms INTEGER,
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_task_tool_calls_step
        ON task_tool_calls(step_id, created_at);

      CREATE INDEX IF NOT EXISTS idx_task_tool_calls_plan
        ON task_tool_calls(plan_id, created_at);

      CREATE INDEX IF NOT EXISTS idx_task_tool_calls_name
        ON task_tool_calls(tool_name, created_at);
    `);

    // HITL 中断交互表（§4.1.4）：完整交互日志（含 choice/input + 响应 + 审计/回放），与 task_steps 快查列互补
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS task_interrupts (
        id TEXT PRIMARY KEY,
        plan_id TEXT,
        step_id TEXT,
        type TEXT NOT NULL,
        prompt TEXT NOT NULL,
        options_json TEXT,
        allow_custom INTEGER,
        mask INTEGER,
        risk_level TEXT,
        response TEXT,
        status TEXT NOT NULL DEFAULT 'pending'
          CHECK (status IN ('pending','resolved','expired')),
        created_at TEXT NOT NULL,
        resolved_at TEXT
      );

      CREATE INDEX IF NOT EXISTS idx_task_interrupts_plan
        ON task_interrupts(plan_id, created_at);
      CREATE INDEX IF NOT EXISTS idx_task_interrupts_step
        ON task_interrupts(step_id, created_at);

      -- 授权缓存 / 信任档案（§4.8.2）：精确键查（工具名 + 风险类），不入向量库
      CREATE TABLE IF NOT EXISTS trust_grants (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL,
        tool_name TEXT NOT NULL,
        risk_class TEXT NOT NULL,
        granted_at TEXT NOT NULL,
        expires_at TEXT,
        UNIQUE(tool_name, risk_class)
      );
    `);

    // 迁移: 为已有表添加嵌套步骤字段（如果不存在）
    try { this.db.exec(`ALTER TABLE task_steps ADD COLUMN parent_step_id TEXT`); } catch {}
    try { this.db.exec(`ALTER TABLE task_steps ADD COLUMN depth INTEGER NOT NULL DEFAULT 0`); } catch {}
    try { this.db.exec(`ALTER TABLE task_steps ADD COLUMN path TEXT NOT NULL DEFAULT ''`); } catch {}
    // 深度思考 + 总结持久化（G1 / G4 补充字段，2026-07-21）
    try { this.db.exec(`ALTER TABLE task_plans ADD COLUMN planner_thinking TEXT NOT NULL DEFAULT ''`); } catch {}
    try { this.db.exec(`ALTER TABLE task_plans ADD COLUMN summary_text TEXT NOT NULL DEFAULT ''`); } catch {}
    try { this.db.exec(`ALTER TABLE task_steps ADD COLUMN thinking TEXT NOT NULL DEFAULT ''`); } catch {}
    // 二次确认持久化（G6 补充字段，2026-07-21）
    try { this.db.exec(`ALTER TABLE task_steps ADD COLUMN requires_confirm INTEGER NOT NULL DEFAULT 0`); } catch {}
    try { this.db.exec(`ALTER TABLE task_steps ADD COLUMN confirm_status TEXT NOT NULL DEFAULT ''`); } catch {}
    try { this.db.exec(`ALTER TABLE task_steps ADD COLUMN confirm_message TEXT NOT NULL DEFAULT ''`); } catch {}
  }

  /**
   * 列出所有会话（按更新时间倒序）
   */
  listSessions(): SessionMeta[] {
    const rows = this.db.prepare(`
      SELECT c.*, COUNT(m.id) as message_count
      FROM conversations c
      LEFT JOIN messages m ON m.conversation_id = c.id AND m.role = 'user'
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
   * 按 project_path 去重列出工作空间。
   * 同一目录保留最近更新的 session，作为该工作空间入口。
   */
  listWorkspaces(): SessionMeta[] {
    const rows = this.db.prepare(`
      SELECT c.*, COUNT(m.id) as message_count
      FROM conversations c
      LEFT JOIN messages m ON m.conversation_id = c.id AND m.role = 'user'
      WHERE c.id = (
        SELECT c2.id FROM conversations c2
        WHERE c2.project_path = c.project_path
        ORDER BY c2.updated_at DESC, c2.id DESC
        LIMIT 1
      )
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
        INSERT INTO messages (id, conversation_id, role, content, tool_calls, tool_results, plan_id, tokens, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);

      for (const m of messages) {
        const msgId = (m as unknown as Record<string, unknown>).id as string ?? randomUUID();
        const msgTimestamp = (m as unknown as Record<string, unknown>).timestamp
          ? new Date((m as unknown as Record<string, unknown>).timestamp as number).toISOString()
          : now;
        insertMsg.run(
          msgId,
          id,
          m.role,
          typeof m.content === 'string' ? m.content : JSON.stringify(m.content),
          m.tool_calls ? JSON.stringify(m.tool_calls) : null,
          (m as any).toolResults ? JSON.stringify((m as any).toolResults) : null,
          (m as any).planId ?? null,
          Math.ceil((typeof m.content === 'string' ? m.content.length : JSON.stringify(m.content || '').length) / 3.5),
          msgTimestamp,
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
      SELECT id, role, content, tool_calls, tool_results, plan_id, tokens, created_at
      FROM messages
      WHERE conversation_id = ?
      ORDER BY created_at ASC
    `).all(id) as Array<{
      id: string; role: string; content: string; tool_calls: string | null;
      tool_results: string | null; plan_id: string | null; tokens: number; created_at: string;
    }>;

    return rows.map((r) => ({
      role: r.role as Message['role'],
      content: r.content,
      tool_calls: r.tool_calls ? JSON.parse(r.tool_calls) : undefined,
      id: r.id,
      toolResults: r.tool_results ? JSON.parse(r.tool_results) : undefined,
      planId: r.plan_id ?? undefined,
      timestamp: new Date(r.created_at).getTime(),
    }));
  }

  /**
   * 更新单条消息的 content 和 tool_results
   */
  updateMessage(
    sessionId: string,
    messageId: string,
    content: string,
    toolResults?: any[],
  ): void {
    this.db.prepare(`
      UPDATE messages
      SET content = ?, tool_results = ?, tokens = ?
      WHERE id = ? AND conversation_id = ?
    `).run(
      content,
      toolResults ? JSON.stringify(toolResults) : null,
      Math.ceil(content.length / 3.5),
      messageId,
      sessionId,
    );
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
      LEFT JOIN messages m ON m.conversation_id = c.id AND m.role = 'user'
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
   * 按（规范化后的）项目路径查找最近更新的会话。
   *
   * 落地"1 目录 : N 任务 / per_workspace"决策：选目录时用它判断该目录是否
   * 已有会话——已有则切换到最近一个，避免改写既有会话路径造成"选 A 显示 B"。
   * 归一比较交由 {@link normalizeProjectPath}，可容忍盘符大小写/斜杠差异。
   *
   * @param projectPath 目标目录路径（任意书写形式）
   * @returns 命中的会话元信息；无匹配返回 null
   */
  findLatestSessionByPath(projectPath: string): SessionMeta | null {
    const target = normalizeProjectPath(projectPath);
    if (!target) return null;
    const rows = this.db.prepare(`
      SELECT c.*, COUNT(m.id) as message_count
      FROM conversations c
      LEFT JOIN messages m ON m.conversation_id = c.id AND m.role = 'user'
      GROUP BY c.id
      ORDER BY c.updated_at DESC, c.id DESC
    `).all() as Array<{
      id: string; name: string; project_path: string; model: string;
      created_at: string; updated_at: string; message_count: number;
    }>;
    const match = rows.find((r) => normalizeProjectPath(r.project_path) === target);
    if (!match) return null;
    return {
      id: match.id,
      name: match.name,
      projectPath: match.project_path,
      model: match.model,
      createdAt: match.created_at,
      updatedAt: match.updated_at,
      messageCount: match.message_count,
    };
  }

  // ============================================================
  // Task Plan CRUD
  // ============================================================

  /**
   * 保存/更新一个任务计划（task_plans 表）。
   *
   * 通过 INSERT OR REPLACE 实现幂等写入；若状态为 running 则同时记录 started_at。
   */
  saveTaskPlan(plan: {
    id: string; sessionId: string; userMessage: string; goal: string; scope: string;
    constraints: string[]; stepsCount: number; status: string;
    totalComplexity?: number; estimatedDuration?: string;
  }): void {
    this.db.prepare(`
      INSERT OR REPLACE INTO task_plans (id, session_id, user_message, goal, scope, constraints_json,
        steps_count, status, total_complexity, estimated_duration, started_at, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      plan.id, plan.sessionId, plan.userMessage, plan.goal, plan.scope,
      JSON.stringify(plan.constraints), plan.stepsCount, plan.status,
      plan.totalComplexity ?? null, plan.estimatedDuration ?? null,
      plan.status === 'running' ? new Date().toISOString() : null,
      new Date().toISOString(),
    );
  }

  /**
   * 批量保存某计划的步骤（task_steps 表）。
   *
   * 在事务中写入，支持嵌套步骤字段（parentStepId/depth/path）。
   */
  saveTaskSteps(planId: string, steps: Array<{
    id: string; index: number; title: string; description: string;
    safety: string; complexity: string; dependencies: string[];
    /** 嵌套字段（P1-2）：来自 TaskPlanner 生成的 parentStepId/depth/path */
    parentStepId?: string; depth?: number; path?: string;
  }>): void {
    const stmt = this.db.prepare(`
      INSERT OR REPLACE INTO task_steps (id, plan_id, parent_step_id, depth, path,
        step_index, title, description,
        safety, complexity, dependencies_json, status, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)
    `);
    const now = new Date().toISOString();
    const insertAll = this.db.transaction(() => {
      for (const step of steps) {
        stmt.run(
          step.id, planId,
          (step as any).parentStepId || null,
          (step as any).depth || 0,
          (step as any).path || '',
          step.index, step.title, step.description,
          step.safety, step.complexity, JSON.stringify(step.dependencies), now,
        );
      }
    });
    insertAll();
  }

  /**
   * 局部更新任务计划字段（状态、当前步骤索引、起止时间）。
   *
   * 仅拼接调用方提供的字段，避免覆盖未传字段。
   */
  updateTaskPlan(id: string, updates: {
    status?: string; currentStepIndex?: number; completedAt?: string; startedAt?: string;
    plannerThinking?: string; summaryText?: string;
  }): void {
    const sets: string[] = [];
    const vals: unknown[] = [];
    if (updates.status !== undefined) { sets.push('status = ?'); vals.push(updates.status); }
    if (updates.currentStepIndex !== undefined) { sets.push('current_step_index = ?'); vals.push(updates.currentStepIndex); }
    if (updates.completedAt !== undefined) { sets.push('completed_at = ?'); vals.push(updates.completedAt); }
    if (updates.startedAt !== undefined) { sets.push('started_at = ?'); vals.push(updates.startedAt); }
    if (updates.plannerThinking !== undefined) { sets.push('planner_thinking = ?'); vals.push(updates.plannerThinking); }
    if (updates.summaryText !== undefined) { sets.push('summary_text = ?'); vals.push(updates.summaryText); }
    if (sets.length === 0) return;
    vals.push(id);
    this.db.prepare(`UPDATE task_plans SET ${sets.join(', ')} WHERE id = ?`).run(...vals);
  }

  /**
   * 局部更新单个步骤字段（状态、结果摘要、错误信息、工具调用、起止时间）。
   *
   * 与 updateTaskPlan 同为动态 SET 拼接，只更新传入字段。
   */
  updateTaskStep(id: string, updates: {
    status?: string; resultSummary?: string; errorMessage?: string;
    toolCallsJson?: string; startedAt?: string; completedAt?: string; thinking?: string;
    requiresConfirm?: boolean; confirmStatus?: string; confirmMessage?: string;
  }): void {
    const sets: string[] = [];
    const vals: unknown[] = [];
    if (updates.status !== undefined) { sets.push('status = ?'); vals.push(updates.status); }
    if (updates.resultSummary !== undefined) { sets.push('result_summary = ?'); vals.push(updates.resultSummary); }
    if (updates.errorMessage !== undefined) { sets.push('error_message = ?'); vals.push(updates.errorMessage); }
    if (updates.toolCallsJson !== undefined) { sets.push('tool_calls_json = ?'); vals.push(updates.toolCallsJson); }
    if (updates.thinking !== undefined) { sets.push('thinking = ?'); vals.push(updates.thinking); }
    if (updates.requiresConfirm !== undefined) { sets.push('requires_confirm = ?'); vals.push(updates.requiresConfirm ? 1 : 0); }
    if (updates.confirmStatus !== undefined) { sets.push('confirm_status = ?'); vals.push(updates.confirmStatus); }
    if (updates.confirmMessage !== undefined) { sets.push('confirm_message = ?'); vals.push(updates.confirmMessage); }
    if (updates.startedAt !== undefined) { sets.push('started_at = ?'); vals.push(updates.startedAt); }
    if (updates.completedAt !== undefined) { sets.push('completed_at = ?'); vals.push(updates.completedAt); }
    if (sets.length === 0) return;
    vals.push(id);
    this.db.prepare(`UPDATE task_steps SET ${sets.join(', ')} WHERE id = ?`).run(...vals);
  }

  /**
   * 批量插入步骤产生的工具调用记录（task_tool_calls 表）。
   *
   * 单事务写入，用于审计与回放每一步执行了哪些工具。
   */
  batchInsertToolCalls(calls: Array<{
    id: string; stepId: string; planId: string; toolName: string;
    requestJson: string; responseJson: string; status: string; durationMs: number;
  }>): void {
    const stmt = this.db.prepare(`
      INSERT INTO task_tool_calls (id, step_id, plan_id, tool_name, request_json,
        response_json, status, duration_ms, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const now = new Date().toISOString();
    const insertAll = this.db.transaction(() => {
      for (const c of calls) {
        stmt.run(c.id, c.stepId, c.planId, c.toolName, c.requestJson,
          c.responseJson, c.status, c.durationMs, now);
      }
    });
    insertAll();
  }

  /**
   * 写入一条 HITL 中断交互记录（§4.1.4 / §4.6.4），状态初始为 pending。
   *
   * 每次 core executePlan 发出 interrupt 时调用，作为「结构化快查（task_steps）」之外的完整留痕，
   * 供回放/审计。mask 类凭证不在此落明文（脱敏在 resolve 时处理）。
   */
  saveTaskInterrupt(rec: {
    id: string; planId?: string; stepId?: string; type: string; prompt: string;
    options?: Array<{ id: string; label: string }>; allowCustom?: boolean; mask?: boolean; riskLevel?: string;
  }): void {
    this.db.prepare(`
      INSERT OR REPLACE INTO task_interrupts
        (id, plan_id, step_id, type, prompt, options_json, allow_custom, mask, risk_level, status, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)
    `).run(
      rec.id, rec.planId ?? null, rec.stepId ?? null, rec.type, rec.prompt,
      rec.options ? JSON.stringify(rec.options) : null,
      rec.allowCustom ? 1 : 0, rec.mask ? 1 : 0, rec.riskLevel ?? null,
      new Date().toISOString(),
    );
  }

  /**
   * 更新一条 HITL 中断交互的响应与状态（§4.6.4）。
   *
   * @param id 中断 id
   * @param response 用户响应（已脱敏：mask 类应传入占位符而非明文）
   */
  resolveTaskInterrupt(id: string, response: string): void {
    this.db.prepare(`
      UPDATE task_interrupts SET status = 'resolved', response = ?, resolved_at = ? WHERE id = ?
    `).run(response, new Date().toISOString(), id);
  }

  /**
   * 记录一条授权缓存 / 信任档案（§4.8.2）：按「工具名 + 风险类」精确键查维度落库，
   * 供同会话后续同类操作直接放行（信任渐进），不入向量库。
   */
  saveTrustGrant(rec: { sessionId: string; toolName: string; riskClass: string; expiresAt?: string }): void {
    this.db.prepare(`
      INSERT OR REPLACE INTO trust_grants (id, session_id, tool_name, risk_class, granted_at, expires_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(
      `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`,
      rec.sessionId, rec.toolName, rec.riskClass,
      new Date().toISOString(), rec.expiresAt ?? null,
    );
  }

  /**
   * 查询某「工具名 + 风险类」的未过期授权缓存（§4.8.2）。
   *
   * @returns 命中则返回记录，否则 null（需重新确认）
   */
  getTrustGrant(toolName: string, riskClass: string, sessionId: string): {
    id: string; sessionId: string; toolName: string; riskClass: string; grantedAt: string; expiresAt: string | null;
  } | null {
    const row = this.db.prepare(`
      SELECT * FROM trust_grants
      WHERE session_id = ? AND tool_name = ? AND risk_class = ? AND (expires_at IS NULL OR expires_at > ?)
      ORDER BY granted_at DESC LIMIT 1
    `).get(sessionId, toolName, riskClass, new Date().toISOString()) as any;
    if (!row) return null;
    return {
      id: row.id, sessionId: row.session_id, toolName: row.tool_name, riskClass: row.risk_class,
      grantedAt: row.granted_at, expiresAt: row.expires_at ?? null,
    };
  }

  /**
   * 删除一条授权缓存 / 信任档案（§4.8.2「收回」）：用户在前端主动撤销对某「工具名+风险类」的记住授权。
   */
  deleteTrustGrant(sessionId: string, toolName: string, riskClass: string): void {
    this.db.prepare(`
      DELETE FROM trust_grants WHERE session_id = ? AND tool_name = ? AND risk_class = ?
    `).run(sessionId, toolName, riskClass);
  }

  /**
   * 列出本会话全部授权缓存（§4.8.2「信任管理」面板用）。
   */
  listTrustGrants(sessionId: string): Array<{ id: string; toolName: string; riskClass: string; grantedAt: string; expiresAt: string | null }> {
    const rows = this.db.prepare(`
      SELECT * FROM trust_grants WHERE session_id = ? ORDER BY granted_at DESC
    `).all(sessionId) as any[];
    return rows.map((row) => ({
      id: row.id, toolName: row.tool_name, riskClass: row.risk_class,
      grantedAt: row.granted_at, expiresAt: row.expires_at ?? null,
    }));
  }

  /**
   * 按 ID 获取任务计划详情，反序列化 constraints_json 等 JSON 字段。
   */
  getTaskPlan(planId: string): {
    id: string; sessionId: string; userMessage: string; goal: string; scope: string;
    constraints: string[]; stepsCount: number; status: string; currentStepIndex: number;
    totalComplexity?: number; estimatedDuration?: string;
    startedAt?: string; completedAt?: string; createdAt: string;
    plannerThinking?: string; summaryText?: string;
  } | null {
    const row = this.db.prepare(`SELECT * FROM task_plans WHERE id = ?`).get(planId) as Record<string, unknown> | undefined;
    if (!row) return null;
    return {
      id: row.id as string,
      sessionId: row.session_id as string,
      userMessage: row.user_message as string,
      goal: row.goal as string,
      scope: row.scope as string,
      constraints: JSON.parse(row.constraints_json as string),
      stepsCount: row.steps_count as number,
      status: row.status as string,
      currentStepIndex: row.current_step_index as number,
      totalComplexity: row.total_complexity as number | undefined,
      estimatedDuration: row.estimated_duration as string | undefined,
      startedAt: row.started_at as string | undefined,
      completedAt: row.completed_at as string | undefined,
      createdAt: row.created_at as string,
      plannerThinking: (row.planner_thinking as string) || undefined,
      summaryText: (row.summary_text as string) || undefined,
    };
  }

  /**
   * 获取某计划的所有步骤（按 step_index 排序，扁平）。
   */
  getTaskSteps(planId: string): unknown[] {
    return this.db.prepare(
      `SELECT * FROM task_steps WHERE plan_id = ? ORDER BY step_index`
    ).all(planId) as unknown[];
  }

  /**
   * 获取某计划的所有步骤，并按下级关系组装为嵌套树。
   *
   * 扁平顺序仍按 step_index（便于 AgentLoop 顺序执行）；树结构（children 数组）
   * 供前端按 depth/path 递归渲染折叠面板（P2-2）。
   */
  getTaskStepsTree(planId: string): unknown[] {
    const flat = this.db.prepare(
      `SELECT * FROM task_steps WHERE plan_id = ? ORDER BY step_index`
    ).all(planId) as Array<Record<string, unknown>>;
    return this.buildTaskStepTree(flat);
  }

  /**
   * 将扁平步骤列表按 parent_step_id 组装为嵌套树（children 数组）。
   *
   * @param flat 按 step_index 升序的扁平步骤行
   * @returns 根步骤数组，每个节点带 children（递归）
   */
  private buildTaskStepTree(flat: Array<Record<string, unknown>>): unknown[] {
    const byId = new Map<string, any>();
    const roots: any[] = [];
    for (const row of flat) {
      byId.set(row.id as string, { ...row, children: [] });
    }
    for (const row of flat) {
      const node = byId.get(row.id as string);
      const parentId = (row.parent_step_id as string) || null;
      if (parentId && byId.has(parentId)) {
        byId.get(parentId).children.push(node);
      } else {
        roots.push(node);
      }
    }
    return roots;
  }

  /**
   * 获取某会话最新（最近创建）的任务计划摘要。
   */
  getLatestTaskPlan(sessionId: string): {
    id: string; sessionId: string; status: string; currentStepIndex: number;
    stepsCount: number; startedAt?: string; completedAt?: string;
  } | null {
    const row = this.db.prepare(
      `SELECT id, session_id, status, current_step_index, steps_count, started_at, completed_at
       FROM task_plans WHERE session_id = ? ORDER BY created_at DESC LIMIT 1`
    ).get(sessionId) as Record<string, unknown> | undefined;
    if (!row) return null;
    return {
      id: row.id as string,
      sessionId: row.session_id as string,
      status: row.status as string,
      currentStepIndex: row.current_step_index as number,
      stepsCount: row.steps_count as number,
      startedAt: row.started_at as string | undefined,
      completedAt: row.completed_at as string | undefined,
    };
  }

  /**
   * 获取某计划的全部工具调用记录（按时间正序）。
   */
  getTaskToolCalls(planId: string): unknown[] {
    return this.db.prepare(
      `SELECT * FROM task_tool_calls WHERE plan_id = ? ORDER BY created_at ASC`
    ).all(planId) as unknown[];
  }

  /**
   * 获取某会话最新计划的完整快照（计划 + 步骤 + 工具调用），用于 UI 恢复渲染。
   */
  getLatestTaskSnapshot(sessionId: string): {
    plan: {
      id: string; sessionId: string; status: string; currentStepIndex: number;
      stepsCount: number; startedAt?: string; completedAt?: string;
    } | null;
    steps: unknown[];
    /** 嵌套树（按 parent_step_id 组装），供前端递归渲染折叠面板（P2-2） */
    stepsTree: unknown[];
    toolCalls: unknown[];
    /** 简单任务标记：无 plan 记录且会话已有 assistant 回复时为真（P2-1 修复空白面板） */
    simpleTaskDone: boolean;
  } {
    const plan = this.getLatestTaskPlan(sessionId);
    if (!plan) {
      // 简单任务/纯问答场景：无 plan 记录。若该会话已有 assistant 回复，则视为「简单任务已完成」
      const cnt = (this.db.prepare(
        `SELECT COUNT(*) AS c FROM messages WHERE session_id = ? AND role = 'assistant'`
      ).get(sessionId) as { c: number });
      return { plan: null, steps: [], stepsTree: [], toolCalls: [], simpleTaskDone: cnt.c > 0 };
    }
    const steps = this.getTaskSteps(plan.id);
    const stepsTree = this.getTaskStepsTree(plan.id);
    const toolCalls = this.getTaskToolCalls(plan.id);
    return { plan, steps, stepsTree, toolCalls, simpleTaskDone: false };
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
