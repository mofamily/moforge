/**
 * 本地数据库只读查看（#229）。
 *
 * 用途：用户删除会话后，希望**直接看见**数据库里对应的行确实没了，而不是只能靠界面列表推断。
 * 设计约束（安全红线）：
 * - 全程只读：以 readOnly 打开 sessions.db，只执行 SELECT / PRAGMA 查询；
 * - 表名白名单：只接受 sqlite_master 里实际存在的表，杜绝拼接任意 SQL；
 * - 分页上限：单次最多 200 行，避免把整个库拉进浏览器；
 * - 敏感列脱敏：列名含 key/secret/token/password 的值一律打码后再下发。
 *
 * 不引入新依赖：Node 22 内置 node:sqlite（实验特性，仅在本机只读查看场景使用）。
 */
import { Router } from "express";
import { createRequire } from "node:module";
import path from "node:path";
import { dataPath } from "@moforge/core";
import { authRequired, tokenValid } from "../auth.js";

const requireCjs = createRequire(import.meta.url);

type SqliteDb = {
  prepare(sql: string): {
    all(...params: unknown[]): Record<string, unknown>[];
    get(...params: unknown[]): Record<string, unknown> | undefined;
  };
  close(): void;
};
type SqliteCtor = new (filename: string, options?: { readOnly?: boolean }) => SqliteDb;

/**
 * #232 审核修正（启动阻断级）：node:sqlite 自 **Node 22.5** 才提供，
 * 且 readOnly 选项自 **Node 22.12** 才支持。旧实现把 require("node:sqlite") 放在**模块顶层**：
 * - Node 20 / 21 / 22.0~22.4 → 抛 ERR_UNKNOWN_BUILTIN_MODULE → data.js 模块求值失败
 *   → app.js 导入失败 → **整个 web server 起不来**（项目 engines 声明的是 node>=20）；
 * - Node 22.5~22.11 → readOnly 选项被**静默忽略**，数据库以读写模式打开，
 *   「全程只读」的承诺不成立。
 *
 * 改为惰性加载 + 明确降级：拿不到就只在调用接口时返回 503 提示升级，不影响服务启动。
 */
let sqliteCtor: SqliteCtor | null = null;
let sqliteLoadError = "";
function loadSqlite(): SqliteCtor | null {
  if (sqliteCtor) return sqliteCtor;
  if (sqliteLoadError) return null;
  try {
    // @types/node 22 尚未声明 node:sqlite，用 createRequire 动态取，避免 tsc 报错
    const mod = requireCjs("node:sqlite") as { DatabaseSync?: SqliteCtor };
    if (!mod?.DatabaseSync) throw new Error("node:sqlite 未提供 DatabaseSync");
    sqliteCtor = mod.DatabaseSync;
    return sqliteCtor;
  } catch (err) {
    sqliteLoadError = (err as Error)?.message || String(err);
    return null;
  }
}

export const dataRouter: Router = Router();

/**
 * #232 审核修正（安全）：本接口返回**完整对话正文**与工具出入参
 * （tool_calls.request_json / response_json 可能含 read_file 读到的 .env 内容），
 * 敏感度不低于 /api/config/secrets。而全局 cors() 是通配、authRequired 默认关闭，
 * 若不做二次校验，用户浏览任意第三方网页时该页可静默拉取本地全部会话数据库。
 *
 * 这里按项目既有约定（routes/config.ts 的 /secrets 接口）补二次校验：
 * 只有配置了 AUTH_TOKEN 且本次请求携带合法令牌时才放行。
 */
function requireAuth(req: any, res: any): boolean {
  if (!authRequired) return true;
  if (tokenValid(req)) return true;
  res.status(401).json({ error: "未授权：查看数据库明细需配置并携带有效的 AUTH_TOKEN" });
  return false;
}

/** 每次请求独立开一个只读连接，避免与写入进程（better-sqlite3 + WAL）长期争用文件句柄。 */
function openReadonly(): SqliteDb {
  const Ctor = loadSqlite();
  if (!Ctor) {
    throw new Error(
      `当前 Node 版本不支持 node:sqlite（${sqliteLoadError || "未知原因"}），`
      + `请升级到 Node >= 22.13 后再使用数据库查看功能。`,
    );
  }
  return new Ctor(dataPath("sessions.db"), { readOnly: true });
}

function quoteIdent(name: string): string {
  // 标识符只由字母数字下划线组成，且用双引号包裹；不满足直接拒绝
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) throw new Error("非法表名");
  return `"${name}"`;
}

function listTableNames(db: ReturnType<typeof openReadonly>): string[] {
  const rows = db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
    .all();
  return rows.map((r) => String(r.name));
}

/** 表中文释义：让「看数据」这件事对使用者可读，而不是一堆英文表名。 */
const TABLE_LABELS: Record<string, string> = {
  conversations: "会话主表",
  messages: "对话消息",
  tool_calls: "工具调用",
  agent_activity: "执行流活动",
  agent_events: "Agent 事件",
  agent_trace: "执行轨迹",
  attachments: "附件元数据",
  context_usage: "上下文占用",
  good_thoughts: "思考沉淀",
  model_meta: "模型元数据",
  notifications: "系统通知",
  round_summaries: "每轮总结",
  task_interrupts: "中断/HITL 记录",
  task_plans: "任务计划",
  task_steps: "任务步骤",
  trust_grants: "授权记录",
  usage_stats: "用量统计",
  user_preferences: "用户偏好",
  user_profile: "用户画像",
  schema_migrations: "结构迁移记录",
  sqlite_sequence: "自增序列（SQLite 内部）",
};

const SENSITIVE = /(key|secret|token|password|credential)/i;
/**
 * #232 审核修正：计数类列名含 "token"（messages.tokens / usage_stats.prompt_tokens 等），
 * 但它们是**数字统计**而非凭据。旧实现把它们一并打码 → 数字变成 "****2345"，
 * 反而没法核对用量。显式排除这一类。
 */
const SENSITIVE_COUNT_COLUMN = /^(tokens|prompt_tokens|completion_tokens|total_tokens|cached_tokens|reasoning_tokens)$/i;
/** #1211：分页上限提到 1000（前端可选 50/200/500/1000），仍单次封顶避免拉爆浏览器 */
const MAX_LIMIT = 1000;

function maskRow(row: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(row)) {
    if (SENSITIVE.test(k) && !SENSITIVE_COUNT_COLUMN.test(k) && v != null && String(v).length > 0) {
      out[k] = "****" + String(v).slice(-4);
    } else if (typeof v === "string" && v.length > 400) {
      // #1211：列表不再传输长文本/大 JSON 正文，只给长度占位；完整内容走 /table/:name/row 单行接口
      out[k] = `[长文本 ${v.length} 字符 · 点「查看」获取完整内容]`;
    } else {
      out[k] = v;
    }
  }
  return out;
}

/** GET / — 所有表 + 行数 + 列数 + 中文释义。 */
dataRouter.get("/", (req, res) => {
  if (!requireAuth(req, res)) return;
  let db: SqliteDb | null = null;
  try {
    db = openReadonly();
    const names = listTableNames(db);
    const tables = names.map((name) => {
      // #232 审核修正：quoteIdent 对非常规表名（带空格/连字符/中文）会抛「非法表名」，
      // 而旧代码把整张清单包在一个 map 里 → 一个怪表名就让**整个清单接口 500**，
      // 连其它正常表都看不到。这里对非常规表名只列元信息（rows=-1 表示未统计），其余照常。
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) {
        return { name, label: TABLE_LABELS[name] ?? name, rows: -1, columns: -1 };
      }
      const ident = quoteIdent(name);
      const count = Number(db!.prepare(`SELECT COUNT(*) AS n FROM ${ident}`).get()?.n ?? 0);
      const cols = db!.prepare(`PRAGMA table_info(${ident})`).all().length;
      return { name, label: TABLE_LABELS[name] ?? name, rows: count, columns: cols };
    });
    res.json({ path: dataPath("sessions.db"), tables });
  } catch (err) {
    res.status(500).json({ error: (err as Error)?.message || String(err) });
  } finally {
    db?.close();
  }
});

/** GET /table/:name — 分页查看某张表的内容（只读、脱敏、截断）。 */
dataRouter.get("/table/:name", (req, res) => {
  if (!requireAuth(req, res)) return;
  let db: SqliteDb | null = null;
  try {
    db = openReadonly();
    const name = String(req.params.name || "");
    if (!listTableNames(db).includes(name)) {
      return res.status(404).json({ error: "表不存在" });
    }
    // #232 审核修正：非整数（?limit=1.5）会被 SQLite 判为 datatype mismatch → 500。
    // 这里统一取整并夹到合法区间。
    const limit = Math.min(MAX_LIMIT, Math.max(1, Math.floor(Number(req.query.limit) || 50)));
    const offset = Math.max(0, Math.floor(Number(req.query.offset) || 0));
    const ident = quoteIdent(name);
    const total = Number(db.prepare(`SELECT COUNT(*) AS n FROM ${ident}`).get()?.n ?? 0);
    const rows = db.prepare(`SELECT * FROM ${ident} LIMIT ? OFFSET ?`).all(limit, offset);
    res.json({ name, total, limit, offset, rows: rows.map(maskRow) });
  } catch (err) {
    res.status(500).json({ error: (err as Error)?.message || String(err) });
  } finally {
    db?.close();
  }
});

/**
 * #1211：GET /table/:name/row?offset=N — 取单行完整数据（列表占位时用）。
 * 仍走只读 + 白名单 + 敏感列脱敏，但不再截断长文本/JSON，供「查看」弹窗展示。
 */
dataRouter.get("/table/:name/row", (req, res) => {
  if (!requireAuth(req, res)) return;
  let db: SqliteDb | null = null;
  try {
    db = openReadonly();
    const name = String(req.params.name || "");
    if (!listTableNames(db).includes(name)) return res.status(404).json({ error: "表不存在" });
    const offset = Math.max(0, Math.floor(Number(req.query.offset) || 0));
    const ident = quoteIdent(name);
    // 用 LIMIT 1 OFFSET 定位到该行；单行查询即使含大 JSON 也可控
    const row = db.prepare(`SELECT * FROM ${ident} LIMIT 1 OFFSET ?`).get(offset);
    if (!row) return res.status(404).json({ error: "行不存在（可能已被删除）" });
    res.json({ name, offset, row: maskRowFull(row) });
  } catch (err) {
    res.status(500).json({ error: (err as Error)?.message || String(err) });
  } finally {
    db?.close();
  }
});

/** 详情用脱敏：只打码敏感列，不截断长度。 */
function maskRowFull(row: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(row)) {
    if (SENSITIVE.test(k) && !SENSITIVE_COUNT_COLUMN.test(k) && v != null && String(v).length > 0) {
      out[k] = "****" + String(v).slice(-4);
    } else {
      out[k] = v;
    }
  }
  return out;
}

/**
 * GET /session/:id — 按会话 id 统计各表残留行数。
 * 删除前后各调一次即可直观确认「这个会话的数据真的没了」。
 */
dataRouter.get("/session/:id", (req, res) => {
  if (!requireAuth(req, res)) return;
  let db: SqliteDb | null = null;
  try {
    db = openReadonly();
    const sid = String(req.params.id || "");
    const result: Array<{ table: string; label: string; rows: number }> = [];
    for (const name of listTableNames(db)) {
      const ident = quoteIdent(name);
      const cols = db.prepare(`PRAGMA table_info(${ident})`).all() as Array<{ name: string }>;
      // #232 审核修正：conversations 表的主键列名是 **`id`**（值即会话 id），
      // 旧正则只认 session_id/conversation_id/sessionId → 该表被整表跳过，
      // 用户最想确认的「会话自身那一行」恰好查不到（而它恰恰是最该看到已清零的一行）。
      const idCol = cols.find((c) =>
        name === "conversations"
          ? /^id$/i.test(c.name)
          : /^(session_id|conversation_id|sessionId)$/i.test(c.name),
      );
      if (!idCol) continue;
      const n = Number(
        db.prepare(`SELECT COUNT(*) AS n FROM ${ident} WHERE "${idCol.name}" = ?`).get(sid)?.n ?? 0,
      );
      result.push({ table: name, label: TABLE_LABELS[name] ?? name, rows: n });
    }
    res.json({ sessionId: sid, tables: result, total: result.reduce((s, t) => s + t.rows, 0) });
  } catch (err) {
    res.status(500).json({ error: (err as Error)?.message || String(err) });
  } finally {
    db?.close();
  }
});
