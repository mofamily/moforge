/**
 * SQLite 会话持久化管理器
 *
 * 用 SQLite 数据库替代 JSON 文件存储对话历史。
 * 数据库文件位于 ~/.mofang/sessions.db
 *
 * 设计理由：
 * - SQLite 支持结构化查询（按时间/项目/关键词搜索历史）
 * - WAL 模式支持并发读写
 * - 单文件存储，无需额外服务
 * - better-sqlite3 同步 API，性能优异
 *
 * 参考：Design Doc 数据模型 (design.md:429-465)
 */

import Database from "better-sqlite3";
import { writeFileSync, readFileSync } from "fs";
import path from "path";
import os from "os";
import { randomUUID } from "crypto";
import type { Message, TraceEntry, SessionTokenStat, TotalTokenStat } from "../types";
import type { UserProfileEntry } from "../rag/rag-types";
import { dataPath } from "../config/data-dir";

const DB_PATH = dataPath("sessions.db");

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
  if (!p) return "";
  let s = p.trim().replace(/\\/g, "/");
  s = s.replace(/\/+$/, "");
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
  /** 关联的项目（工作区）路径 —— 层1：agent 绑定层（一个目录一个 agent） */
  projectPath: string;
  /**
   * 任务隔离子目录 —— 层2：运行时隔离层（§2.3，两层目录模型 v2.1）。
   *
   * 形如 `<projectPath>/task-YYYYMMDD-HHMMSS-<slug>/`，每个任务（会话）独享；
   * 空串表示旧会话（向前兼容），运行时回退使用 projectPath，行为与历史版本一致。
   * 首次执行时由 guardedRun 懒生成并通过 updateWorkspaceDir 落库。
   */
  workspaceDir: string;
  /**
   * 绑定的目录级 agent ID（§3.1 AgentRegistry 预留字段）。
   * 当前由 AgentRegistry 按 projectPath 归一键管理，可为空。
   */
  agentId?: string;
  /**
   * agent 类型（B 预留）：default=目录级工作 agent；
   * worker/planner 为后续多 agent 协作预留，当前不参与运行逻辑。
   */
  agentType?: "default" | "worker" | "planner";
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
 * conversations 表查询行（含 JOIN 出的 message_count）。
 * workspace_dir/agent_id/agent_type 在旧库行上可能为 NULL。
 */
interface ConversationRow {
  id: string;
  name: string;
  project_path: string;
  workspace_dir: string | null;
  agent_id: string | null;
  agent_type: string | null;
  model: string;
  created_at: string;
  updated_at: string;
  message_count: number;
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
    this.db.pragma("journal_mode = WAL");
    this.db.pragma("foreign_keys = ON");
    this.initSchema();
  }

  /**
   * 创建数据库表结构（幂等：全部 IF NOT EXISTS + 旧库 ALTER 迁移）
   *
   * 各表职责与「为什么需要」：
   * - conversations：会话元数据（名称/项目路径/模型/更新时间）。每会话一行，是 messages、
   *   task_plans 的父表；以 id 主键 + ON DELETE CASCADE 级联清理子表。
   * - messages：对话消息扁平表，含 role/content/tool_calls/tool_results，plan_id 关联产出它的计划。
   * - task_plans / task_steps / task_tool_calls：任务规划三级结构，分别存计划、步骤、逐步工具调用。
   * - task_interrupts：HITL 中断交互日志（审计/回放），与 task_steps 快查列互补。
   * - trust_grants：授权缓存（按「工具名+风险类」精确键查，不入向量库）。
   * - agent_events：原始事件流（思考流重放 §10.4 层2）。
   * - good_thoughts：用户标记的好思考（长期记忆 §6.8）。
   * 旧库迁移用 try-catch 包裹 ALTER（SQLite 不支持 ADD COLUMN IF NOT EXISTS），列已存在则静默忽略。
   */
  private initSchema(): void {
    // —— 迁移框架（P4）：用 schema_migrations 表记录已应用的迁移版本，保证幂等与可追踪 ——
    const applied = new Set<number>();
    try {
      this.db.exec(`CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL)`);
      const rows = this.db.prepare(`SELECT version FROM schema_migrations`).all() as { version: number }[];
      rows.forEach((r) => applied.add(r.version));
    } catch { /* ignore */ }
    const hasColumn = (table: string, col: string): boolean => {
      const info = this.db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[];
      return info.some((c) => c.name === col);
    };
    /** 幂等迁移：列不存在才 ALTER，且无论是否已应用都登记版本（便于追溯，不再靠 try-catch 吞错） */
    const migrate = (version: number, table: string, col: string, sql: string): void => {
      if (applied.has(version)) return;
      if (!hasColumn(table, col)) this.db.exec(sql);
      this.db.prepare(`INSERT OR IGNORE INTO schema_migrations(version, applied_at) VALUES(?, ?)`)
        .run(version, new Date().toISOString());
    };

    // 核心会话表：conversations（会话元数据）+ messages（对话消息）。
    // conversations 为父表，messages 通过 ON DELETE CASCADE 随会话删除而清理。
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS conversations (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        project_path TEXT NOT NULL DEFAULT '',
        workspace_dir TEXT NOT NULL DEFAULT '',
        agent_id TEXT,
        agent_type TEXT,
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

    // 迁移旧表：用统一 migrate() 幂等补齐历史列（版本化、可追踪，不再靠 try-catch 吞错）
    migrate(1, "messages", "tool_results", `ALTER TABLE messages ADD COLUMN tool_results TEXT`);
    migrate(2, "conversations", "workspace_dir", `ALTER TABLE conversations ADD COLUMN workspace_dir TEXT NOT NULL DEFAULT ''`);
    migrate(3, "conversations", "agent_id", `ALTER TABLE conversations ADD COLUMN agent_id TEXT`);
    migrate(4, "conversations", "agent_type", `ALTER TABLE conversations ADD COLUMN agent_type TEXT`);
    migrate(5, "messages", "plan_id", `ALTER TABLE messages ADD COLUMN plan_id TEXT`);
    // 旧库可能缺该索引，补建（幂等）
    try {
      this.db.exec(`CREATE INDEX IF NOT EXISTS idx_messages_plan ON messages(plan_id)`);
    } catch {
      /* ignore */
    }

    // 任务执行三级表：task_plans=一次任务的整体计划；task_steps=计划拆出的步骤（可嵌套）；
    // task_tool_calls=每步实际执行的工具调用。三者均 ON DELETE CASCADE 挂在父表上，删计划即清步骤与调用。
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

      -- 原始 Agent 事件流（§10.4 层2 重放）：存逐事件原始流，供「思考流重放」还原
      CREATE TABLE IF NOT EXISTS agent_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        session_id TEXT NOT NULL,
        event_type TEXT NOT NULL,
        payload TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_agent_events_session
        ON agent_events(session_id, id);

      -- 思考标注（§6.8/§10.1 📌）：用户标记的好思考，沉淀到 SQLite 长期记忆
      CREATE TABLE IF NOT EXISTS good_thoughts (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL,
        step_id TEXT,
        content TEXT NOT NULL,
        category TEXT NOT NULL DEFAULT 'general',
        hidden INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_good_thoughts_session
        ON good_thoughts(session_id, created_at);

      -- P0 用量统计（§10.7 持久化）：按 (会话, 模型) 聚合 token 与估算成本，供 /api/stats 查询。
      -- 采用 (session_id, model) 主键 + 增量累加（addUsage 走 ON CONFLICT DO UPDATE 累加），
      -- 使多次运行的消耗能准确累计，不重复覆盖。
      CREATE TABLE IF NOT EXISTS usage_stats (
        session_id TEXT NOT NULL,
        model TEXT NOT NULL DEFAULT '',
        prompt_tokens INTEGER NOT NULL DEFAULT 0,
        completion_tokens INTEGER NOT NULL DEFAULT 0,
        total_tokens INTEGER NOT NULL DEFAULT 0,
        cost_usd REAL NOT NULL DEFAULT 0,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (session_id, model)
      );

      CREATE INDEX IF NOT EXISTS idx_usage_stats_session
        ON usage_stats(session_id, updated_at);

      -- 能力 B：Agent 循环轨迹（会话级，落库 SQLite agent_trace 表）。
      -- 四类 kind：context / llm_request / llm_response / tool。内容已脱敏，按 (session_id, ts, turn) 排布。
      CREATE TABLE IF NOT EXISTS agent_trace (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL,
        turn INTEGER NOT NULL DEFAULT 0,
        step_id TEXT,
        kind TEXT NOT NULL,
        ts TEXT NOT NULL,
        entry_json TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_agent_trace_session
        ON agent_trace(session_id, ts);
      CREATE INDEX IF NOT EXISTS idx_agent_trace_kind
        ON agent_trace(session_id, kind, ts);
    `);

    // 能力 B-2：前端「Agent 执行过程」可读时间线（按 assistant 消息 id 归类，落库 SQLite，刷新可回放）。
    // 与 agent_trace（详细层：参数/结果/token/耗时）分层：本表只存对话区「本轮执行过程」的有序段序列
    // （文字 / 思考 / 元信息 / 工具行 / 文件改动），供刷新后按会话回放，不再依赖 localStorage（不符合桌面包隐私本地化目标）。
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS agent_activity (
        session_id TEXT NOT NULL,
        message_id TEXT NOT NULL,
        segments_json TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (session_id, message_id)
      );
    `);

    // 能力 B-2 补（#25）：逐轮「本轮对话总结」持久化（与 agent_activity 同源 SQLite，刷新可回放）。
    // Agent 执行过程（agent_activity）已在 #4/#14 落库；但「本轮对话总结」此前仅存前端内存，
    // 刷新即丢。此处用独立表按 (session_id, message_id) 存结构化 TaskSummary JSON，
    // 刷新时由前端 activity.load 一并回放写入 taskStore.roundSummaries。
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS round_summaries (
        session_id TEXT NOT NULL,
        message_id TEXT NOT NULL,
        summary_json TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (session_id, message_id)
      );
    `);

    // 嵌套步骤 + 深度思考/总结 + 二次确认字段（版本化幂等迁移）
    migrate(6, "task_steps", "parent_step_id", `ALTER TABLE task_steps ADD COLUMN parent_step_id TEXT`);
    migrate(7, "task_steps", "depth", `ALTER TABLE task_steps ADD COLUMN depth INTEGER NOT NULL DEFAULT 0`);
    migrate(8, "task_steps", "path", `ALTER TABLE task_steps ADD COLUMN path TEXT NOT NULL DEFAULT ''`);
    migrate(9, "task_plans", "planner_thinking", `ALTER TABLE task_plans ADD COLUMN planner_thinking TEXT NOT NULL DEFAULT ''`);
    migrate(10, "task_plans", "summary_text", `ALTER TABLE task_plans ADD COLUMN summary_text TEXT NOT NULL DEFAULT ''`);
    migrate(11, "task_steps", "thinking", `ALTER TABLE task_steps ADD COLUMN thinking TEXT NOT NULL DEFAULT ''`);
    migrate(12, "task_steps", "requires_confirm", `ALTER TABLE task_steps ADD COLUMN requires_confirm INTEGER NOT NULL DEFAULT 0`);
    migrate(13, "task_steps", "confirm_status", `ALTER TABLE task_steps ADD COLUMN confirm_status TEXT NOT NULL DEFAULT ''`);
    migrate(14, "task_steps", "confirm_message", `ALTER TABLE task_steps ADD COLUMN confirm_message TEXT NOT NULL DEFAULT ''`);
    // 记忆 pin（P4）：好思考可置顶常驻上下文
    migrate(15, "good_thoughts", "pinned", `ALTER TABLE good_thoughts ADD COLUMN pinned INTEGER NOT NULL DEFAULT 0`);

    // 用户偏好沉淀表（P4）：显式、持久化的用户偏好，供 agent 读取/写入（偏好沉淀）
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS user_preferences (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL,
        category TEXT NOT NULL DEFAULT 'general',
        updated_at TEXT NOT NULL
      );
    `);
    try {
      this.db.exec(`CREATE INDEX IF NOT EXISTS idx_user_preferences_cat ON user_preferences(category)`);
    } catch { /* ignore */ }

    // 用户画像结构化表（记忆根因修复）：不依赖 embedding 的持久化真相源。
    // 此前画像只写入向量集合 user_profile，一旦 embedding 不可用（如 Ollama 无 /v1/embeddings、
    // 或 apiKey 失效）写入即被静默吞掉 → 记忆永久为空（"暂无记忆"）。改为结构化 SQLite 作为主存储，
    // 向量集合仅作语义检索增强；结构化写入始终成功，记忆即可见、可召回。
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS user_profile (
        id TEXT PRIMARY KEY,
        kind TEXT NOT NULL DEFAULT 'preference',
        text TEXT NOT NULL,
        session_id TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        last_seen_at TEXT NOT NULL,
        UNIQUE(kind, text)
      )
    `);
    try {
      this.db.exec(`CREATE INDEX IF NOT EXISTS idx_user_profile_seen ON user_profile(last_seen_at)`);
    } catch { /* ignore */ }
  }

  /**
   * conversations 行 → SessionMeta 的统一映射。
   *
   * 兼容旧库：workspace_dir 可能为 NULL/''（旧会话），映射为空串，
   * 由上层回退到 projectPath（两层目录模型的向前兼容约定）。
   */
  private toMeta(r: ConversationRow): SessionMeta {
    return {
      id: r.id,
      name: r.name,
      projectPath: r.project_path,
      workspaceDir: r.workspace_dir ?? "",
      agentId: r.agent_id ?? undefined,
      agentType: (r.agent_type as SessionMeta["agentType"]) ?? undefined,
      model: r.model,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
      messageCount: r.message_count,
    };
  }

  // ============================================================
  // 会话生命周期：create(saveSession) / list(listSessions) / get(loadSession) /
  //               append(updateMessage) / delete(deleteSession)
  // 说明：会话「创建/更新」统一走 saveSession 的 UPSERT（见其注释），而非 INSERT OR REPLACE；
  //       消息则是「全量替换」语义（saveSession 内 DELETE+INSERT），与会话元数据 UPSERT 不同。
  // ============================================================

  /**
   * 列出所有会话（按更新时间倒序）
   */
  listSessions(): SessionMeta[] {
    const rows = this.db
      .prepare(
        `
      SELECT c.*, COUNT(m.id) as message_count
      FROM conversations c
      LEFT JOIN messages m ON m.conversation_id = c.id AND m.role = 'user'
      GROUP BY c.id
      ORDER BY c.updated_at DESC
    `,
      )
      .all() as ConversationRow[];

    return rows.map((r) => this.toMeta(r));
  }

  /**
   * 按 project_path 去重列出工作空间。
   * 同一目录保留最近更新的 session，作为该工作空间入口。
   */
  listWorkspaces(): SessionMeta[] {
    const rows = this.db
      .prepare(
        `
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
    `,
      )
      .all() as ConversationRow[];

    return rows.map((r) => this.toMeta(r));
  }

  /**
   * 保存会话（创建或更新）
   *
   * 使用 UPSERT（INSERT ... ON CONFLICT(id) DO UPDATE）策略：
   * - 新会话：插入元数据和消息
   * - 已存在的会话：仅更新元数据和消息，**不删除旧行**
   *
   * 注意：曾用 `INSERT OR REPLACE`，但其语义是"先 DELETE 旧行再 INSERT 新行"，
   * 而 conversations 是 messages / task_plans / task_steps / task_tool_calls 的父表
   * （均 ON DELETE CASCADE），REPLACE 的删除会级联清空这些子表；saveSession 只重插
   * messages、不重插任务计划，导致每保存一次会话（每次 addMessage）就丢失该会话的任务
   * 规划数据。改用 UPSERT 后不再触发级联，任务持久化（G7）得以保留。
   */
  saveSession(
    id: string,
    name: string,
    messages: Message[],
    projectPath?: string,
    model?: string,
    workspaceDir?: string,
    agentId?: string,
    agentType?: string,
  ): void {
    const now = new Date().toISOString();

    const upsertConv = this.db.transaction(() => {
      const existing = this.db
        .prepare(
          "SELECT created_at, workspace_dir, agent_id, agent_type FROM conversations WHERE id = ?",
        )
        .get(id) as
        | {
            created_at: string;
            workspace_dir: string | null;
            agent_id: string | null;
            agent_type: string | null;
          }
        | undefined;

      const createdAt = existing?.created_at ?? now;
      // 未显式传入时保留既有值（避免 INSERT OR REPLACE 把旧值冲掉）
      const wsDir = workspaceDir ?? existing?.workspace_dir ?? "";
      const aId = agentId ?? existing?.agent_id ?? null;
      const aType = agentType ?? existing?.agent_type ?? null;

      // 关键：不能用 INSERT OR REPLACE（会先删父行 → 级联清空 task_plans 等子表）。
      // 改用 UPSERT（ON CONFLICT DO UPDATE）：不删除旧行，不触发级联，保留 created_at。
      this.db
        .prepare(
          `
        INSERT INTO conversations
          (id, name, project_path, workspace_dir, agent_id, agent_type, model, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          name = excluded.name,
          project_path = excluded.project_path,
          workspace_dir = excluded.workspace_dir,
          agent_id = excluded.agent_id,
          agent_type = excluded.agent_type,
          model = excluded.model,
          updated_at = excluded.updated_at
      `,
        )
        .run(id, name, projectPath ?? "", wsDir, aId, aType, model ?? "", createdAt, now);

      // F6 消息增量持久化：将「DELETE 全量 + INSERT」改为按消息 id 的 upsert。
      // 旧实现先 DELETE 再全量 INSERT，若同一会话的两个写路径（如主线程 addMessage 与
      // 工具回调 updateMessage）各持一份 messages 并发调用 saveSession，后者的 DELETE 会
      // 抹掉前者刚 INSERT 的行，造成「丢消息」。改为逐条 INSERT OR REPLACE（messages 为叶子表，
      // 无级联子表依赖），每条消息独立落库、互不覆盖；随后清理「入参集合外、DB 仍残留」的行，
      // 既保留全量替换语义，又消除并发互相覆盖的竞态。
      const upsertMsg = this.db.prepare(`
        INSERT INTO messages (id, conversation_id, role, content, tool_calls, tool_results, plan_id, tokens, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          role = excluded.role,
          content = excluded.content,
          tool_calls = excluded.tool_calls,
          tool_results = excluded.tool_results,
          plan_id = excluded.plan_id,
          tokens = excluded.tokens,
          created_at = excluded.created_at
      `);

      const incomingIds: string[] = [];
      for (const m of messages) {
        const msgId = ((m as unknown as Record<string, unknown>).id as string) ?? randomUUID();
        incomingIds.push(msgId);
        const msgTimestamp = (m as unknown as Record<string, unknown>).timestamp
          ? new Date((m as unknown as Record<string, unknown>).timestamp as number).toISOString()
          : now;
        upsertMsg.run(
          msgId,
          id,
          m.role,
          typeof m.content === "string" ? m.content : JSON.stringify(m.content),
          m.tool_calls ? JSON.stringify(m.tool_calls) : null,
          (m as any).toolResults ? JSON.stringify((m as any).toolResults) : null,
          (m as any).planId ?? null,
          Math.ceil(
            (typeof m.content === "string"
              ? m.content.length
              : JSON.stringify(m.content || "").length) / 3.5,
          ),
          msgTimestamp,
        );
      }

      // 清理调用方已从会话中移除、但 DB 仍残留的消息（保证全量语义），
      // 同时规避旧实现「整表 DELETE」带来的并发竞态。
      if (incomingIds.length > 0) {
        const placeholders = incomingIds.map(() => "?").join(",");
        this.db
          .prepare(`DELETE FROM messages WHERE conversation_id = ? AND id NOT IN (${placeholders})`)
          .run(id, ...incomingIds);
      } else {
        this.db.prepare("DELETE FROM messages WHERE conversation_id = ?").run(id);
      }
    });

    upsertConv();
  }

  /**
   * 加载会话的所有消息
   */
  loadSession(id: string): Message[] {
    const rows = this.db
      .prepare(
        `
      SELECT id, role, content, tool_calls, tool_results, plan_id, tokens, created_at
      FROM messages
      WHERE conversation_id = ?
      ORDER BY created_at ASC
    `,
      )
      .all(id) as Array<{
      id: string;
      role: string;
      content: string;
      tool_calls: string | null;
      tool_results: string | null;
      plan_id: string | null;
      tokens: number;
      created_at: string;
    }>;

    return rows.map((r) => ({
      role: r.role as Message["role"],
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
  updateMessage(sessionId: string, messageId: string, content: string, toolResults?: any[]): void {
    this.db
      .prepare(
        `
      UPDATE messages
      SET content = ?, tool_results = ?, tokens = ?
      WHERE id = ? AND conversation_id = ?
    `,
      )
      .run(
        content,
        toolResults ? JSON.stringify(toolResults) : null,
        Math.ceil(content.length / 3.5),
        messageId,
        sessionId,
      );
  }

  /**
   * 更新会话的任务隔离子目录（层2，§2.3）。
   *
   * 说明（F3 注释修正）：建会话时由 `saveSession(...workspaceDir)` 已落库，guardedRun 并不懒生成子目录
   * （旧会话 workspaceDir 为空者按 §2.6 直接回退 projectPath）。本方法作为「显式覆盖 workspaceDir」的
   * 公共工具保留——例如会话工作区被手动迁移后，可单独调用以持久化新路径，而无需重存整段消息。
   *
   * @param id 会话 ID
   * @param workspaceDir 任务隔离子目录绝对路径
   * @returns 是否有行被更新
   */
  updateWorkspaceDir(id: string, workspaceDir: string): boolean {
    const result = this.db
      .prepare("UPDATE conversations SET workspace_dir = ?, updated_at = ? WHERE id = ?")
      .run(workspaceDir, new Date().toISOString(), id);
    return result.changes > 0;
  }

  /**
   * 更新会话绑定的 agent 信息（§3.1 AgentRegistry 使用）。
   *
   * @param id 会话 ID
   * @param agentId 目录级 agent ID
   * @param agentType agent 类型（default/worker/planner），缺省 default
   * @returns 是否有行被更新
   */
  updateAgentBinding(id: string, agentId: string, agentType = "default"): boolean {
    const result = this.db
      .prepare("UPDATE conversations SET agent_id = ?, agent_type = ? WHERE id = ?")
      .run(agentId, agentType, id);
    return result.changes > 0;
  }

  /**
   * 删除会话及其所有消息
   */
  deleteSession(id: string): boolean {
    const result = this.db.prepare("DELETE FROM conversations WHERE id = ?").run(id);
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
      const conv = this.db.prepare("SELECT * FROM conversations WHERE id = ?").get(id) as
        Record<string, unknown> | undefined;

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

      writeFileSync(exportPath, JSON.stringify(data, null, 2), "utf-8");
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
      const raw = readFileSync(filePath, "utf-8");
      const data = JSON.parse(raw) as {
        id?: string;
        name?: string;
        messages?: Message[];
        projectPath?: string;
        model?: string;
      };

      const id = data.id ?? `import-${Date.now()}`;
      const name = data.name ?? "Imported Session";
      const messages = data.messages ?? [];
      const projectPath = data.projectPath ?? "";
      const model = data.model ?? "";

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
    const date = now.toISOString().slice(0, 10).replace(/-/g, "");
    const time = now.toTimeString().slice(0, 8).replace(/:/g, "");
    return `${date}-${time}-${Math.random().toString(36).slice(2, 8)}`;
  }

  /**
   * 获取会话元数据
   */
  getSessionMeta(id: string): SessionMeta | null {
    const row = this.db
      .prepare(
        `
      SELECT c.*, COUNT(m.id) as message_count
      FROM conversations c
      LEFT JOIN messages m ON m.conversation_id = c.id AND m.role = 'user'
      WHERE c.id = ?
      GROUP BY c.id
    `,
      )
      .get(id) as ConversationRow | undefined;

    if (!row) return null;

    return this.toMeta(row);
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
    const rows = this.db
      .prepare(
        `
      SELECT c.*, COUNT(m.id) as message_count
      FROM conversations c
      LEFT JOIN messages m ON m.conversation_id = c.id AND m.role = 'user'
      GROUP BY c.id
      ORDER BY c.updated_at DESC, c.id DESC
    `,
      )
      .all() as ConversationRow[];
    const match = rows.find((r) => normalizeProjectPath(r.project_path) === target);
    if (!match) return null;
    return this.toMeta(match);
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
    id: string;
    sessionId: string;
    userMessage: string;
    goal: string;
    scope: string;
    constraints: string[];
    stepsCount: number;
    status: string;
    totalComplexity?: number;
    estimatedDuration?: string;
  }): void {
    // 用 UPSERT 替代 INSERT OR REPLACE:task_plans 是 task_steps/task_tool_calls 的父表
    // (ON DELETE CASCADE),REPLACE 会先删父行→级联清子表;本方法只重插计划行、不重插步骤,
    // 复用同 id 重新保存计划时会丢失已记录的执行步骤/工具调用。UPSERT 不删旧行,保留子表。
    this.db
      .prepare(
        `
      INSERT INTO task_plans (id, session_id, user_message, goal, scope, constraints_json,
        steps_count, status, total_complexity, estimated_duration, started_at, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        session_id = excluded.session_id,
        user_message = excluded.user_message,
        goal = excluded.goal,
        scope = excluded.scope,
        constraints_json = excluded.constraints_json,
        steps_count = excluded.steps_count,
        status = excluded.status,
        total_complexity = excluded.total_complexity,
        estimated_duration = excluded.estimated_duration,
        started_at = excluded.started_at
    `,
      )
      .run(
        plan.id,
        plan.sessionId,
        plan.userMessage,
        plan.goal,
        plan.scope,
        JSON.stringify(plan.constraints),
        plan.stepsCount,
        plan.status,
        plan.totalComplexity ?? null,
        plan.estimatedDuration ?? null,
        plan.status === "running" ? new Date().toISOString() : null,
        new Date().toISOString(),
      );
  }

  /**
   * 批量保存某计划的步骤（task_steps 表）。
   *
   * 在事务中写入，支持嵌套步骤字段（parentStepId/depth/path）。
   */
  saveTaskSteps(
    planId: string,
    steps: Array<{
      id: string;
      index: number;
      title: string;
      description: string;
      safety: string;
      complexity: string;
      dependencies: string[];
      /** 嵌套字段（P1-2）：来自 TaskPlanner 生成的 parentStepId/depth/path */
      parentStepId?: string;
      depth?: number;
      path?: string;
    }>,
  ): void {
    // UPSERT 替代 REPLACE:task_steps 是 task_tool_calls 的父表(ON DELETE CASCADE),
    // REPLACE 会先删步骤行→级联清该步已记录的工具调用;本方法只重插步骤、不重插工具调用,
    // 复用 step id 重新保存时会丢失执行记录。UPSERT 不删旧行,保留 task_tool_calls。
    const stmt = this.db.prepare(`
      INSERT INTO task_steps (id, plan_id, parent_step_id, depth, path,
        step_index, title, description,
        safety, complexity, dependencies_json, status, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)
      ON CONFLICT(id) DO UPDATE SET
        plan_id = excluded.plan_id,
        parent_step_id = excluded.parent_step_id,
        depth = excluded.depth,
        path = excluded.path,
        step_index = excluded.step_index,
        title = excluded.title,
        description = excluded.description,
        safety = excluded.safety,
        complexity = excluded.complexity,
        dependencies_json = excluded.dependencies_json,
        status = excluded.status
    `);
    const now = new Date().toISOString();
    const insertAll = this.db.transaction(() => {
      for (const step of steps) {
        stmt.run(
          step.id,
          planId,
          (step as any).parentStepId || null,
          (step as any).depth || 0,
          (step as any).path || "",
          step.index,
          step.title,
          step.description,
          step.safety,
          step.complexity,
          JSON.stringify(step.dependencies),
          now,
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
  updateTaskPlan(
    id: string,
    updates: {
      status?: string;
      currentStepIndex?: number;
      completedAt?: string;
      startedAt?: string;
      plannerThinking?: string;
      summaryText?: string;
    },
  ): void {
    const sets: string[] = [];
    const vals: unknown[] = [];
    if (updates.status !== undefined) {
      sets.push("status = ?");
      vals.push(updates.status);
    }
    if (updates.currentStepIndex !== undefined) {
      sets.push("current_step_index = ?");
      vals.push(updates.currentStepIndex);
    }
    if (updates.completedAt !== undefined) {
      sets.push("completed_at = ?");
      vals.push(updates.completedAt);
    }
    if (updates.startedAt !== undefined) {
      sets.push("started_at = ?");
      vals.push(updates.startedAt);
    }
    if (updates.plannerThinking !== undefined) {
      sets.push("planner_thinking = ?");
      vals.push(updates.plannerThinking);
    }
    if (updates.summaryText !== undefined) {
      sets.push("summary_text = ?");
      vals.push(updates.summaryText);
    }
    if (sets.length === 0) return;
    vals.push(id);
    this.db.prepare(`UPDATE task_plans SET ${sets.join(", ")} WHERE id = ?`).run(...vals);
  }

  /**
   * 局部更新单个步骤字段（状态、结果摘要、错误信息、工具调用、起止时间）。
   *
   * 与 updateTaskPlan 同为动态 SET 拼接，只更新传入字段。
   */
  updateTaskStep(
    id: string,
    updates: {
      status?: string;
      resultSummary?: string;
      errorMessage?: string;
      toolCallsJson?: string;
      startedAt?: string;
      completedAt?: string;
      thinking?: string;
      requiresConfirm?: boolean;
      confirmStatus?: string;
      confirmMessage?: string;
    },
  ): void {
    const sets: string[] = [];
    const vals: unknown[] = [];
    if (updates.status !== undefined) {
      sets.push("status = ?");
      vals.push(updates.status);
    }
    if (updates.resultSummary !== undefined) {
      sets.push("result_summary = ?");
      vals.push(updates.resultSummary);
    }
    if (updates.errorMessage !== undefined) {
      sets.push("error_message = ?");
      vals.push(updates.errorMessage);
    }
    if (updates.toolCallsJson !== undefined) {
      sets.push("tool_calls_json = ?");
      vals.push(updates.toolCallsJson);
    }
    if (updates.thinking !== undefined) {
      sets.push("thinking = ?");
      vals.push(updates.thinking);
    }
    if (updates.requiresConfirm !== undefined) {
      sets.push("requires_confirm = ?");
      vals.push(updates.requiresConfirm ? 1 : 0);
    }
    if (updates.confirmStatus !== undefined) {
      sets.push("confirm_status = ?");
      vals.push(updates.confirmStatus);
    }
    if (updates.confirmMessage !== undefined) {
      sets.push("confirm_message = ?");
      vals.push(updates.confirmMessage);
    }
    if (updates.startedAt !== undefined) {
      sets.push("started_at = ?");
      vals.push(updates.startedAt);
    }
    if (updates.completedAt !== undefined) {
      sets.push("completed_at = ?");
      vals.push(updates.completedAt);
    }
    if (sets.length === 0) return;
    vals.push(id);
    this.db.prepare(`UPDATE task_steps SET ${sets.join(", ")} WHERE id = ?`).run(...vals);
  }

  /**
   * 批量插入步骤产生的工具调用记录（task_tool_calls 表）。
   *
   * 单事务写入，用于审计与回放每一步执行了哪些工具。
   */
  batchInsertToolCalls(
    calls: Array<{
      id: string;
      stepId: string;
      planId: string;
      toolName: string;
      requestJson: string;
      responseJson: string;
      status: string;
      durationMs: number;
    }>,
  ): void {
    const stmt = this.db.prepare(`
      INSERT INTO task_tool_calls (id, step_id, plan_id, tool_name, request_json,
        response_json, status, duration_ms, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const now = new Date().toISOString();
    const insertAll = this.db.transaction(() => {
      for (const c of calls) {
        stmt.run(
          c.id,
          c.stepId,
          c.planId,
          c.toolName,
          c.requestJson,
          c.responseJson,
          c.status,
          c.durationMs,
          now,
        );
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
    id: string;
    planId?: string;
    stepId?: string;
    type: string;
    prompt: string;
    options?: Array<{ id: string; label: string }>;
    allowCustom?: boolean;
    mask?: boolean;
    riskLevel?: string;
  }): void {
    this.db
      .prepare(
        `
      INSERT OR REPLACE INTO task_interrupts
        (id, plan_id, step_id, type, prompt, options_json, allow_custom, mask, risk_level, status, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)
    `,
      )
      .run(
        rec.id,
        rec.planId ?? null,
        rec.stepId ?? null,
        rec.type,
        rec.prompt,
        rec.options ? JSON.stringify(rec.options) : null,
        rec.allowCustom ? 1 : 0,
        rec.mask ? 1 : 0,
        rec.riskLevel ?? null,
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
    this.db
      .prepare(
        `
      UPDATE task_interrupts SET status = 'resolved', response = ?, resolved_at = ? WHERE id = ?
    `,
      )
      .run(response, new Date().toISOString(), id);
  }

  /**
   * 记录一条授权缓存 / 信任档案（§4.8.2）：按「工具名 + 风险类」精确键查维度落库，
   * 供同会话后续同类操作直接放行（信任渐进），不入向量库。
   */
  saveTrustGrant(rec: {
    sessionId: string;
    toolName: string;
    riskClass: string;
    expiresAt?: string;
  }): void {
    this.db
      .prepare(
        `
      INSERT OR REPLACE INTO trust_grants (id, session_id, tool_name, risk_class, granted_at, expires_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `,
      )
      .run(
        `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`,
        rec.sessionId,
        rec.toolName,
        rec.riskClass,
        new Date().toISOString(),
        rec.expiresAt ?? null,
      );
  }

  /**
   * 查询某「工具名 + 风险类」的未过期授权缓存（§4.8.2）。
   *
   * 注意：授权按「工具名 + 风险类」全局生效（表 UNIQUE 约束即如此），不绑定 session_id，
   * 因此跨会话/重启后同类命令不再重复询问。sessionId 参数保留仅为兼容旧调用，不再参与命中。
   *
   * @returns 命中则返回记录，否则 null（需重新确认）
   */
  getTrustGrant(
    toolName: string,
    riskClass: string,
    sessionId?: string,
  ): {
    id: string;
    sessionId: string;
    toolName: string;
    riskClass: string;
    grantedAt: string;
    expiresAt: string | null;
  } | null {
    const row = this.db
      .prepare(
        `
      SELECT * FROM trust_grants
      WHERE tool_name = ? AND risk_class = ? AND (expires_at IS NULL OR expires_at > ?)
      ORDER BY granted_at DESC LIMIT 1
    `,
      )
      .get(toolName, riskClass, new Date().toISOString()) as any;
    if (!row) return null;
    return {
      id: row.id,
      sessionId: row.session_id,
      toolName: row.tool_name,
      riskClass: row.risk_class,
      grantedAt: row.granted_at,
      expiresAt: row.expires_at ?? null,
    };
  }

  /**
   * 删除一条授权缓存 / 信任档案（§4.8.2「收回」）：用户在前端主动撤销对某「工具名+风险类」的记住授权。
   * sessionId 参数保留兼容，不再参与命中（授权全局生效）。
   */
  deleteTrustGrant(sessionId: string | undefined, toolName: string, riskClass: string): void {
    this.db
      .prepare(
        `
      DELETE FROM trust_grants WHERE tool_name = ? AND risk_class = ?
    `,
      )
      .run(toolName, riskClass);
  }

  /**
   * 列出全部授权缓存（§4.8.2「信任管理」面板用）。授权全局生效，故返回全表。
   */
  listTrustGrants(sessionId?: string): Array<{
    id: string;
    toolName: string;
    riskClass: string;
    grantedAt: string;
    expiresAt: string | null;
  }> {
    const rows = this.db
      .prepare(
        `
      SELECT * FROM trust_grants ORDER BY granted_at DESC
    `,
      )
      .all() as any[];
    return rows.map((row) => ({
      id: row.id,
      toolName: row.tool_name,
      riskClass: row.risk_class,
      grantedAt: row.granted_at,
      expiresAt: row.expires_at ?? null,
    }));
  }

  /**
   * 按 ID 获取任务计划详情，反序列化 constraints_json 等 JSON 字段。
   */
  getTaskPlan(planId: string): {
    id: string;
    sessionId: string;
    userMessage: string;
    goal: string;
    scope: string;
    constraints: string[];
    stepsCount: number;
    status: string;
    currentStepIndex: number;
    totalComplexity?: number;
    estimatedDuration?: string;
    startedAt?: string;
    completedAt?: string;
    createdAt: string;
    plannerThinking?: string;
    summaryText?: string;
  } | null {
    const row = this.db.prepare(`SELECT * FROM task_plans WHERE id = ?`).get(planId) as
      Record<string, unknown> | undefined;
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
    return this.db
      .prepare(`SELECT * FROM task_steps WHERE plan_id = ? ORDER BY step_index`)
      .all(planId) as unknown[];
  }

  /**
   * 获取某计划的所有步骤，并按下级关系组装为嵌套树。
   *
   * 扁平顺序仍按 step_index（便于 AgentLoop 顺序执行）；树结构（children 数组）
   * 供前端按 depth/path 递归渲染折叠面板（P2-2）。
   */
  getTaskStepsTree(planId: string): unknown[] {
    const flat = this.db
      .prepare(`SELECT * FROM task_steps WHERE plan_id = ? ORDER BY step_index`)
      .all(planId) as Array<Record<string, unknown>>;
    return this.buildTaskStepTree(flat);
  }

  /**
   * 将扁平步骤列表按 parent_step_id 组装为嵌套树（children 数组）。
   *
   * @param flat 按 step_index 升序的扁平步骤行
   * @returns 根步骤数组，每个节点带 children（递归）
   */
  private buildTaskStepTree(flat: Array<Record<string, unknown>>): unknown[] {
    // 第一遍：把所有扁平步骤放入 Map，并初始化 children 数组（避免第二遍挂子节点时节点尚不存在）
    const byId = new Map<string, any>();
    const roots: any[] = [];
    for (const row of flat) {
      byId.set(row.id as string, { ...row, children: [] });
    }
    // 第二遍：按 parent_step_id 把节点挂到父节点的 children；无父（或父缺失）则作为根步骤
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
    id: string;
    sessionId: string;
    status: string;
    currentStepIndex: number;
    stepsCount: number;
    startedAt?: string;
    completedAt?: string;
  } | null {
    const row = this.db
      .prepare(
        `SELECT id, session_id, status, current_step_index, steps_count, started_at, completed_at
       FROM task_plans WHERE session_id = ? ORDER BY created_at DESC LIMIT 1`,
      )
      .get(sessionId) as Record<string, unknown> | undefined;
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
    return this.db
      .prepare(`SELECT * FROM task_tool_calls WHERE plan_id = ? ORDER BY created_at ASC`)
      .all(planId) as unknown[];
  }

  /**
   * 获取某会话最新计划的完整快照（计划 + 步骤 + 工具调用），用于 UI 恢复渲染。
   */
  getLatestTaskSnapshot(sessionId: string): {
    plan: {
      id: string;
      sessionId: string;
      status: string;
      currentStepIndex: number;
      stepsCount: number;
      startedAt?: string;
      completedAt?: string;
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
      const cnt = this.db
        .prepare(
          `SELECT COUNT(*) AS c FROM messages WHERE conversation_id = ? AND role = 'assistant'`,
        )
        .get(sessionId) as { c: number };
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

  // ============================================================
  // 原始 Agent 事件流 + 思考标注（§10.4 层2 重放 / §6.8 📌）
  // ============================================================

  /** 追加一条原始 Agent 事件（供重放层2 还原思考流） */
  appendAgentEvent(sessionId: string, eventType: string, payload: unknown): void {
    try {
      this.db
        .prepare(
          `INSERT INTO agent_events (session_id, event_type, payload, created_at) VALUES (?, ?, ?, ?)`,
        )
        .run(sessionId, eventType, JSON.stringify(payload ?? {}), new Date().toISOString());
    } catch {
      /* 非关键，忽略 */
    }
  }

  /** 读取会话的原始事件流（按时间顺序） */
  getAgentEvents(
    sessionId: string,
  ): Array<{ eventType: string; payload: unknown; createdAt: string }> {
    try {
      const rows = this.db
        .prepare(
          `SELECT event_type, payload, created_at FROM agent_events WHERE session_id = ? ORDER BY id ASC`,
        )
        .all(sessionId) as Array<{ event_type: string; payload: string; created_at: string }>;
      return rows.map((r) => ({
        eventType: r.event_type,
        payload: JSON.parse(r.payload),
        createdAt: r.created_at,
      }));
    } catch {
      return [];
    }
  }

  /** 保存一条思考标注（📌，§6.8） */
  saveThought(
    id: string,
    sessionId: string,
    content: string,
    category: string,
    stepId?: string,
  ): void {
    try {
      this.db
        .prepare(
          `INSERT OR REPLACE INTO good_thoughts (id, session_id, step_id, content, category, hidden, created_at)
         VALUES (?, ?, ?, ?, ?, 0, ?)`,
        )
        .run(id, sessionId, stepId ?? null, content, category, new Date().toISOString());
    } catch {
      /* 非关键 */
    }
  }

  /** 读取会话的思考标注（pinned 置顶，便于常驻上下文的记忆 pin） */
  getThoughts(
    sessionId: string,
  ): Array<{ id: string; content: string; category: string; hidden: number; pinned: number; createdAt: string }> {
    try {
      const rows = this.db
        .prepare(
          `SELECT id, content, category, hidden, pinned, created_at FROM good_thoughts WHERE session_id = ? ORDER BY pinned DESC, created_at ASC`,
        )
        .all(sessionId) as Array<{
        id: string;
        content: string;
        category: string;
        hidden: number;
        pinned: number;
        created_at: string;
      }>;
      return rows.map((r) => ({
        id: r.id,
        content: r.content,
        category: r.category,
        hidden: r.hidden,
        pinned: r.pinned,
        createdAt: r.created_at,
      }));
    } catch {
      return [];
    }
  }

  /** 隐藏/显示某类思考（§10.1 用户可隐藏某类思考） */
  setThoughtHidden(id: string, hidden: boolean): void {
    try {
      this.db.prepare(`UPDATE good_thoughts SET hidden = ? WHERE id = ?`).run(hidden ? 1 : 0, id);
    } catch {
      /* 非关键 */
    }
  }

  /** 记忆 pin：将一条好思考置顶/取消置顶（P4，常驻上下文） */
  setThoughtPinned(id: string, pinned: boolean): void {
    try {
      this.db.prepare(`UPDATE good_thoughts SET pinned = ? WHERE id = ?`).run(pinned ? 1 : 0, id);
    } catch {
      /* 非关键 */
    }
  }

  /**
   * 偏好沉淀（P4）：写入一条用户偏好（UPSERT，按 key 覆盖）。
   * @param key 偏好键（如 "language"、"editor"、"no_git_push"）
   * @param value 偏好值（字符串）
   * @param category 分类（默认 general）
   */
  setUserPreference(key: string, value: string, category = "general"): void {
    try {
      this.db
        .prepare(
          `INSERT INTO user_preferences (key, value, category, updated_at) VALUES (?, ?, ?, ?)
           ON CONFLICT(key) DO UPDATE SET value = excluded.value, category = excluded.category, updated_at = excluded.updated_at`,
        )
        .run(key, value, category, new Date().toISOString());
    } catch {
      /* 非关键 */
    }
  }

  /** 读取全部用户偏好（按分类、更新时间倒序） */
  getUserPreferences(): Array<{ key: string; value: string; category: string; updatedAt: string }> {
    try {
      const rows = this.db
        .prepare(`SELECT key, value, category, updated_at FROM user_preferences ORDER BY category ASC, updated_at DESC`)
        .all() as Array<{ key: string; value: string; category: string; updated_at: string }>;
      return rows.map((r) => ({ key: r.key, value: r.value, category: r.category, updatedAt: r.updated_at }));
    } catch {
      return [];
    }
  }

  /** 读取单条用户偏好（无则返回 undefined） */
  getUserPreference(key: string): string | undefined {
    try {
      const row = this.db.prepare(`SELECT value FROM user_preferences WHERE key = ?`).get(key) as
        | { value: string }
        | undefined;
      return row?.value;
    } catch {
      return undefined;
    }
  }

  // ============================================================
  // 用户画像结构化存储（记忆根因修复 §问题6）：不依赖 embedding 的持久化真相源
  // ============================================================

  /**
   * 写入一条用户画像（结构化 SQLite，永远可用，不依赖 embedding）。
   *
   * 与向量集合（user_profile）双写：此处是「记忆是否真实留存」的真相源，
   * 即使 embedding 不可用，记忆也能写入、能被面板展示、能在注入时召回。
   * 以 (kind, text) 唯一键做幂等 upsert，重复画像只刷新 last_seen_at，避免记忆膨胀。
   *
   * @throws 结构化落库失败（不再静默吞掉）以暴露问题
   */
  saveUserProfileEntry(rec: { kind: UserProfileEntry["kind"] | string; text: string; sessionId?: string }): void {
    const text = (rec.text || "").trim();
    if (!text) return;
    const kind = rec.kind || "preference";
    const now = new Date().toISOString();
    this.db
      .prepare(
        `
      INSERT INTO user_profile (id, kind, text, session_id, created_at, last_seen_at)
      VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(kind, text) DO UPDATE SET last_seen_at = excluded.last_seen_at
    `,
      )
      .run(
        `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`,
        kind,
        text,
        rec.sessionId || "",
        now,
        now,
      );
  }

  /** 列出全部用户画像条目（记忆面板展示用，按最近出现时间倒序）。 */
  listUserProfileEntries(limit = 500): Array<{
    id: string;
    kind: string;
    text: string;
    sessionId: string;
    createdAt: string;
    lastSeenAt: string;
  }> {
    const rows = this.db
      .prepare(`SELECT * FROM user_profile ORDER BY last_seen_at DESC LIMIT ?`)
      .all(limit) as any[];
    return rows.map((r) => ({
      id: r.id,
      kind: r.kind,
      text: r.text,
      sessionId: r.session_id,
      createdAt: r.created_at,
      lastSeenAt: r.last_seen_at,
    }));
  }

  /** 删除一条用户画像（记忆面板「逐条删除」用）。 */
  deleteUserProfileEntry(id: string): void {
    this.db.prepare(`DELETE FROM user_profile WHERE id = ?`).run(id);
  }

  /** 清空全部用户画像（记忆重置用）。 */
  clearUserProfileEntries(): void {
    this.db.prepare(`DELETE FROM user_profile`).run();
  }

  /**
   * 无 embedding 时的兜底语义检索：关键词包含/子串匹配（不依赖向量）。
   * 用于在向量集合不可用时仍能召回相关记忆注入 system prompt。
   */
  searchUserProfileEntries(query: string, topK = 3): Array<{ id: string; kind: string; text: string; score: number }> {
    const q = (query || "").trim().toLowerCase();
    if (!q) return [];
    const rows = this.db
      .prepare(`SELECT id, kind, text FROM user_profile ORDER BY last_seen_at DESC`)
      .all() as any[];
    return rows
      .map((r) => {
        const t = (r.text as string).toLowerCase();
        let score = 0;
        if (t.includes(q)) {
          score = 1;
        } else {
          const terms = q.split(/[\s,，。、；;:：!！?？]+/).filter(Boolean);
          const hits = terms.filter((term) => term && t.includes(term)).length;
          if (hits > 0 && terms.length > 0) score = hits / terms.length;
        }
        return { id: r.id, kind: r.kind, text: r.text, score };
      })
      .filter((x) => x.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, topK);
  }

  // ============================================================
  // 用量统计（P0 / §10.7）：token 与成本持久化 + 聚合查询
  // ============================================================

  /**
   * 累加某会话在某模型下的 token 与成本消耗（增量写入）。
   *
   * 由 AgentService 在收到 `cost_update` 事件时，按相邻事件的增量调用，
   * 因此即使 AgentLoop 实例跨任务复用（累计值只增不减），也能正确累计每次运行的成本。
   * 主键 (session_id, model) 冲突时累加各列，不覆盖历史。
   *
   * @param sessionId 会话 ID
   * @param model 模型标识
   * @param inTokens 本次增量输入 token
   * @param outTokens 本次增量输出 token
   * @param costUsd 本次增量估算成本（美元）
   */
  addUsage(
    sessionId: string,
    model: string,
    inTokens: number,
    outTokens: number,
    costUsd: number,
  ): void {
    try {
      this.db
        .prepare(
          `
        INSERT INTO usage_stats (session_id, model, prompt_tokens, completion_tokens, total_tokens, cost_usd, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(session_id, model) DO UPDATE SET
          prompt_tokens = prompt_tokens + excluded.prompt_tokens,
          completion_tokens = completion_tokens + excluded.completion_tokens,
          total_tokens = total_tokens + excluded.total_tokens,
          cost_usd = cost_usd + excluded.cost_usd,
          updated_at = excluded.updated_at
      `,
        )
        .run(
          sessionId,
          model || "unknown",
          inTokens || 0,
          outTokens || 0,
          (inTokens || 0) + (outTokens || 0),
          costUsd || 0,
          new Date().toISOString(),
        );
    } catch {
      /* 用量统计失败不致命，不影响主流程 */
    }
  }

  /**
   * 查询用量统计。
   *
   * @param sessionId 指定会话则返回该会话按模型的明细行；不指定则返回全部会话明细行。
   * @returns 每行含 session_id / model / prompt_tokens / completion_tokens / total_tokens / cost_usd / updated_at
   */
  getUsageStats(
    sessionId?: string,
  ): Array<{
    sessionId: string;
    model: string;
    promptTokens: number;
    completionTokens: number;
    totalTokens: number;
    costUsd: number;
    updatedAt: string;
  }> {
    try {
      const rows = sessionId
        ? (this.db
            .prepare(
              `SELECT session_id, model, prompt_tokens, completion_tokens, total_tokens, cost_usd, updated_at
               FROM usage_stats WHERE session_id = ? ORDER BY updated_at DESC`,
            )
            .all(sessionId) as any[])
        : (this.db
            .prepare(
              `SELECT session_id, model, prompt_tokens, completion_tokens, total_tokens, cost_usd, updated_at
               FROM usage_stats ORDER BY updated_at DESC`,
            )
            .all() as any[]);
      return rows.map((r) => ({
        sessionId: r.session_id,
        model: r.model,
        promptTokens: r.prompt_tokens,
        completionTokens: r.completion_tokens,
        totalTokens: r.total_tokens,
        costUsd: r.cost_usd,
        updatedAt: r.updated_at,
      }));
    } catch {
      return [];
    }
  }

  // ===================== 能力 B：Agent 循环轨迹（agent_trace 表） =====================

  /**
   * 追加一条能力 B 轨迹（已脱敏）。
   *
   * 由 AgentService 在收到 `trace` 事件时调用，将完整 entry 以 JSON 落库，
   * 同时按 kind / turn / ts 冗余列方便后续筛选与排序。
   *
   * @param entry 完整 TraceEntry（含 id / sessionId / ts，已在 AgentLoop 侧组装）
   */
  appendTrace(entry: TraceEntry): void {
    try {
      this.db
        .prepare(
          `INSERT OR REPLACE INTO agent_trace (id, session_id, turn, step_id, kind, ts, entry_json)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          entry.id,
          entry.sessionId,
          entry.turn || 0,
          entry.stepId ?? null,
          entry.kind,
          entry.ts,
          JSON.stringify(entry),
        );
    } catch {
      /* 轨迹落库失败不致命，不影响主流程 */
    }
  }

  /**
   * 查询某会话的全部能力 B 轨迹（按时间升序，= 完整 Agent 循环回放序列）。
   *
   * @param sessionId 会话 ID
   * @returns TraceEntry[]（含全部四类 kind）
   */
  getTrace(sessionId: string): TraceEntry[] {
    try {
      const rows = this.db
        .prepare(
          `SELECT entry_json FROM agent_trace WHERE session_id = ? ORDER BY ts ASC, turn ASC`,
        )
        .all(sessionId) as any[];
      return rows.map((r) => JSON.parse(r.entry_json) as TraceEntry);
    } catch {
      return [];
    }
  }

  /**
   * 分页查询某会话的能力 B 轨迹（按时间升序）。
   *
   * @param sessionId 会话 ID
   * @param kind 可选按 kind 过滤（context / llm_request / llm_response / tool）
   * @param limit 每页条数（默认 200）
   * @param offset 偏移（默认 0）
   * @returns TraceEntry[]
   */
  getTracePage(
    sessionId: string,
    kind?: string,
    limit = 200,
    offset = 0,
  ): TraceEntry[] {
    try {
      const rows = kind
        ? (this.db
            .prepare(
              `SELECT entry_json FROM agent_trace WHERE session_id = ? AND kind = ?
               ORDER BY ts ASC, turn ASC LIMIT ? OFFSET ?`,
            )
            .all(sessionId, kind, limit, offset) as any[])
        : (this.db
            .prepare(
              `SELECT entry_json FROM agent_trace WHERE session_id = ?
               ORDER BY ts ASC, turn ASC LIMIT ? OFFSET ?`,
            )
            .all(sessionId, limit, offset) as any[]);
      return rows.map((r) => JSON.parse(r.entry_json) as TraceEntry);
    } catch {
      return [];
    }
  }

  // ===================== 能力 B-2：Agent 执行流（agent_activity 表，前端「Agent 执行过程」可读时间线） =====================

  /**
   * 落库某条 assistant 消息的执行流（有序段序列）。由前端在轮次终态收敛时 POST 到
   * POST /api/stats/activity，server 转调本方法。主键 (session_id, message_id)，
   * 同一轮重复落库以最新一次为准（INSERT OR REPLACE）。
   *
   * @param sessionId 会话 ID
   * @param messageId assistant 消息 ID（全局唯一，作为执行流归类键）
   * @param segments 有序执行段数组（ExecSeg[]，已脱敏；超大文件段由前端裁剪）
   */
  saveActivity(sessionId: string, messageId: string, segments: unknown[]): void {
    try {
      this.db
        .prepare(
          `INSERT OR REPLACE INTO agent_activity (session_id, message_id, segments_json, updated_at)
           VALUES (?, ?, ?, ?)`,
        )
        .run(sessionId, messageId, JSON.stringify(segments), new Date().toISOString());
    } catch {
      /* 执行流落库失败不致命，不影响主流程 */
    }
  }

  /**
   * 查询某会话的全部执行流，按 message_id 归并回 { [messageId]: segments[] }。
   * 供前端刷新时回放（GET /api/stats/activity），与右侧 agent_trace 回放（loadTrace）同机制。
   *
   * @param sessionId 会话 ID
   * @returns Record<messageId, 段序列>
   */
  getActivity(sessionId: string): Record<string, unknown[]> {
    try {
      const rows = this.db
        .prepare(
          `SELECT message_id, segments_json FROM agent_activity WHERE session_id = ? ORDER BY updated_at ASC`,
        )
        .all(sessionId) as any[];
      const out: Record<string, unknown[]> = {};
      for (const r of rows) {
        try {
          out[r.message_id] = JSON.parse(r.segments_json);
        } catch {
          /* 跳过损坏行，避免整体回放失败 */
        }
      }
      return out;
    } catch {
      return {};
    }
  }

  /**
   * 落库某条 assistant 消息的「本轮对话总结」(结构化 TaskSummary JSON)。
   * 主键 (session_id, message_id)，与 agent_activity 同源；轮末收敛时由前端 POST 落库。
   * 解决 #25：刷新后「本轮对话总结」卡片丢失（此前仅存前端内存）。
   *
   * @param sessionId 会话 ID
   * @param messageId assistant 消息 ID（全局唯一，作为归类键）
   * @param summary 结构化 TaskSummary（已 JSON 序列化前的对象）
   */
  saveRoundSummary(sessionId: string, messageId: string, summary: unknown): void {
    try {
      if (!sessionId || !messageId || summary == null) return;
      this.db
        .prepare(
          `INSERT OR REPLACE INTO round_summaries (session_id, message_id, summary_json, updated_at)
           VALUES (?, ?, ?, ?)`,
        )
        .run(sessionId, messageId, JSON.stringify(summary), new Date().toISOString());
    } catch {
      /* 总结落库失败不致命，不影响主流程 */
    }
  }

  /**
   * 查询某会话的全部逐轮总结，按 message_id 归并回 { [messageId]: TaskSummary }。
   * 供前端刷新时回放写入 taskStore.roundSummaries（#25）。
   *
   * @param sessionId 会话 ID
   * @returns Record<messageId, 结构化总结 JSON>
   */
  getRoundSummaries(sessionId: string): Record<string, unknown> {
    try {
      const rows = this.db
        .prepare(
          `SELECT message_id, summary_json FROM round_summaries WHERE session_id = ? ORDER BY updated_at ASC`,
        )
        .all(sessionId) as any[];
      const out: Record<string, unknown> = {};
      for (const r of rows) {
        try {
          out[r.message_id] = JSON.parse(r.summary_json);
        } catch {
          /* 跳过损坏行 */
        }
      }
      return out;
    } catch {
      return {};
    }
  }

  // ===================== 能力 C 层2：Token 统计聚合（usage_stats 权威源） =====================

  /**
   * 单会话 Token 统计聚合（能力 C 层2，§4.4）。
   *
   * token 与成本取自 usage_stats（按 (session_id, model) 已增量累加的权威源）；
   * turns / llmCalls / toolCalls 取自 agent_trace（llm_response / tool 两类计数，提供「轮次/调用次数」视角）。
   *
   * @param sessionId 会话 ID
   * @returns SessionTokenStat
   */
  getSessionTokenStats(sessionId: string): SessionTokenStat {
    const empty: SessionTokenStat = {
      sessionId,
      promptTokens: 0,
      completionTokens: 0,
      totalTokens: 0,
      turns: 0,
      llmCalls: 0,
      toolCalls: 0,
      costUsd: 0,
    };
    try {
      const usage = this.db
        .prepare(
          `SELECT COALESCE(SUM(prompt_tokens),0) AS p, COALESCE(SUM(completion_tokens),0) AS c,
                  COALESCE(SUM(total_tokens),0) AS t, COALESCE(SUM(cost_usd),0) AS cost
           FROM usage_stats WHERE session_id = ?`,
        )
        .get(sessionId) as any;
      const trace = this.db
        .prepare(
          `SELECT kind, COUNT(*) AS cnt FROM agent_trace WHERE session_id = ? GROUP BY kind`,
        )
        .all(sessionId) as any[];
      const traceMap = Object.fromEntries(trace.map((r) => [r.kind, r.cnt]));
      return {
        sessionId,
        promptTokens: usage.p || 0,
        completionTokens: usage.c || 0,
        totalTokens: usage.t || 0,
        turns: traceMap.llm_response || 0,
        llmCalls: traceMap.llm_response || 0,
        toolCalls: traceMap.tool || 0,
        costUsd: usage.cost || 0,
      };
    } catch {
      return empty;
    }
  }

  /**
   * 跨所有会话的 Token 统计聚合（能力 C 层2，§4.4）。
   *
   * @returns TotalTokenStat
   */
  getTotalTokenStats(): TotalTokenStat {
    const empty: TotalTokenStat = {
      promptTokens: 0,
      completionTokens: 0,
      totalTokens: 0,
      sessions: 0,
      turns: 0,
      llmCalls: 0,
      toolCalls: 0,
      costUsd: 0,
    };
    try {
      const usage = this.db
        .prepare(
          `SELECT COUNT(DISTINCT session_id) AS s,
                  COALESCE(SUM(prompt_tokens),0) AS p, COALESCE(SUM(completion_tokens),0) AS c,
                  COALESCE(SUM(total_tokens),0) AS t, COALESCE(SUM(cost_usd),0) AS cost
           FROM usage_stats`,
        )
        .get() as any;
      const trace = this.db
        .prepare(
          `SELECT kind, COUNT(*) AS cnt FROM agent_trace GROUP BY kind`,
        )
        .all() as any[];
      const traceMap = Object.fromEntries(trace.map((r) => [r.kind, r.cnt]));
      return {
        promptTokens: usage.p || 0,
        completionTokens: usage.c || 0,
        totalTokens: usage.t || 0,
        sessions: usage.s || 0,
        turns: traceMap.llm_response || 0,
        llmCalls: traceMap.llm_response || 0,
        toolCalls: traceMap.tool || 0,
        costUsd: usage.cost || 0,
      };
    } catch {
      return empty;
    }
  }
}

/**
 * 进程级单例（懒加载 + 模块级缓存）
 *
 * `_sessionManager` 是模块顶层变量，整个 Node 进程只实例化一次 SessionManager
 * （含一个 better-sqlite3 连接）。后续调用直接返回同一实例——避免重复打开
 * sessions.db 连接、保证 WAL 模式下读写视图一致。首次创建时确保 ~/.mofang 目录存在。
 */
let _sessionManager: SessionManager | null = null;

export function getSessionManager(): SessionManager {
  if (!_sessionManager) {
    const dir = path.dirname(DB_PATH);
    try {
      const { mkdirSync, existsSync } = require("fs");
      if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
    } catch {
      /* ignore */
    }
    _sessionManager = new SessionManager();
  }
  return _sessionManager;
}
