/**
 * MCP Stdio Transport
 *
 * 通过子进程 stdio 与 MCP 服务器通信，使用 JSON-RPC 2.0 消息格式。
 *
 * 消息格式: Content-Type: application/json\r\n\r\n{json}\n
 *
 * 每个请求/响应对通过 id 字段匹配。
 */

import { spawn, ChildProcess } from "child_process";
import type { McpSpawnOptions } from "./mcp-types";
import type {
  JsonRpcRequest,
  JsonRpcResponse,
  JsonRpcNotification,
  JsonRpcMessage,
} from "./mcp-types";

/** JSON-RPC 协议版本号 */
const JSON_RPC_VERSION = "2.0";

/**
 * MCP Stdio Transport：通过子进程 stdio 与 MCP 服务器通信。
 *
 * 负责：spawn 子进程、按 "Content-Type 头 + 空行 + JSON\n" 帧格式收发、
 * 用自增 id 把请求与响应配对、解析通知。所有请求默认 30s 超时。
 */
export class McpStdioTransport {
  /** MCP 服务器子进程（stdio 管道通信） */
  private proc: ChildProcess | null = null;
  /** 自增请求 ID 生成器，用于匹配请求/响应 */
  private requestId = 0;
  /** 进行中的请求：id → resolve/reject，响应到达或超时后移除 */
  private pending: Map<
    number,
    { resolve: (r: JsonRpcResponse) => void; reject: (e: Error) => void }
  > = new Map();
  /** 未解析完整的 stdin 缓冲，按帧边界切割 */
  private buffer = "";
  /** 服务端主动推送的通知处理器（可选） */
  private notificationHandler?: (msg: JsonRpcNotification) => void;

  /**
   * 启动子进程并建立 stdio 通信。
   *
   * #176：不再全量继承 process.env、也不再沿用 server 进程 cwd ——
   * MCP server 常由项目内配置文件声明，全量继承等于把宿主环境变量交给第三方进程。
   */
  async start(command: string, opts: McpSpawnOptions = {}): Promise<void> {
    const parts = parseCommand(command);
    const cmd = parts[0];
    const args = parts.slice(1);

    this.proc = spawn(cmd, args, {
      stdio: ["pipe", "pipe", "pipe"],
      cwd: opts.cwd,
      env: buildMcpEnv(opts.env),
    });

    this.proc.stdout?.on("data", (chunk: Buffer) => this.handleData(chunk.toString()));
    this.proc.stderr?.on("data", (chunk: Buffer) => this.log("stderr", chunk.toString()));
    this.proc.on("error", (err) => this.log("error", err.message));
    this.proc.on("exit", (code) => {
      if (code !== 0) this.log("exit", `process exited with code ${code}`);
    });

    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error("MCP start timeout")), 10000);
      this.proc!.on("spawn", () => {
        clearTimeout(timeout);
        resolve();
      });
    });
  }

  /** 注册通知处理器 (用于处理服务器主动推送的消息) */
  onNotification(handler: (msg: JsonRpcNotification) => void): void {
    this.notificationHandler = handler;
  }

  /** 发送 JSON-RPC 请求并等待响应 */
  async request(method: string, params?: Record<string, unknown>): Promise<JsonRpcResponse> {
    if (!this.proc?.stdin) throw new Error("Transport not started");

    const id = ++this.requestId;
    const req: JsonRpcRequest = { jsonrpc: JSON_RPC_VERSION, id, method, params };

    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`MCP request "${method}" (id=${id}) timed out`));
      }, 30000);

      this.pending.set(id, {
        resolve: (r: JsonRpcResponse) => {
          clearTimeout(timeout);
          resolve(r);
        },
        reject: (e: Error) => {
          clearTimeout(timeout);
          reject(e);
        },
      });

      const payload = JSON.stringify(req);
      const frame = `Content-Type: application/json\r\n\r\n${payload}\n`;
      this.proc!.stdin!.write(frame);
    });
  }

  /** 停止传输并清理 */
  async stop(): Promise<void> {
    try {
      this.proc?.stdin?.end();
    } catch {}
    try {
      this.proc?.kill();
    } catch {}
    this.proc = null;
    // 拒绝所有 pending 请求
    for (const [id, { reject }] of this.pending) {
      reject(new Error(`MCP transport stopped while request id=${id} was pending`));
    }
    this.pending.clear();
  }

  // ---- 数据解析 ----

  /** 累积 stdin 数据，按空行后的 \n 切分完整 JSON-RPC 帧并分发 */
  private handleData(data: string): void {
    this.buffer += data;
    // 解析以 \n 分隔的完整帧
    while (true) {
      const headerEnd = this.buffer.indexOf("\r\n\r\n");
      if (headerEnd === -1) break;

      const bodyStart = headerEnd + 4;
      const bodyEnd = this.buffer.indexOf("\n", bodyStart);
      if (bodyEnd === -1) break;

      const body = this.buffer.substring(bodyStart, bodyEnd);
      this.buffer = this.buffer.substring(bodyEnd + 1);

      try {
        const msg = JSON.parse(body) as JsonRpcMessage;
        this.dispatch(msg);
      } catch {
        this.log("parse", `failed to parse: ${body.slice(0, 200)}`);
      }
    }
  }

  /**
   * 分发一条 JSON-RPC 消息：
   * - 含 result：成功响应，唤醒对应 pending
   * - 含 error：错误响应，同样唤醒 pending 由调用方检查 error 字段
   * - 无 id 的 method：服务端通知，转交 notificationHandler
   */
  private dispatch(msg: JsonRpcMessage): void {
    if ("id" in msg && "result" in msg) {
      // 成功响应
      const pending = this.pending.get(msg.id);
      if (pending) {
        this.pending.delete(msg.id);
        pending.resolve(msg as JsonRpcResponse);
      }
    } else if ("id" in msg && "error" in msg) {
      // 错误响应
      const pending = this.pending.get(msg.id);
      if (pending) {
        this.pending.delete(msg.id);
        pending.resolve(msg as JsonRpcResponse); // caller 检查 error 字段
      }
    } else if ("method" in msg && !("id" in msg)) {
      // 通知 (服务端推送)
      this.notificationHandler?.(msg as JsonRpcNotification);
    }
  }

  /** 日志（当前静默，避免污染 stdout 管道） */
  private log(tag: string, message: string): void {
    // 静默日志，避免污染 stdout
  }
}

/**
 * #176：MCP 子进程环境变量白名单——只给跑起来必需的，其余（含可能的凭据类）不外传。
 * 需要额外变量请在配置里写 `env`。
 */
const MCP_ENV_ALLOWLIST = [
  // 定位可执行文件与用户目录：缺 PATHEXT 时 Windows 解析不到 npx.cmd / npm.cmd，
  // 缺 APPDATA / LOCALAPPDATA 时 npx 找不到缓存与全局前缀 —— 都会让 server 直接起不来。
  "PATH", "PATHEXT", "HOME", "USERPROFILE", "HOMEDRIVE", "HOMEPATH",
  "SYSTEMROOT", "SYSTEMDRIVE", "WINDIR", "COMSPEC", "TEMP", "TMP", "TMPDIR",
  "APPDATA", "LOCALAPPDATA", "ProgramData", "ProgramFiles", "USERDOMAIN", "USERNAME",
  // 终端与本地化
  "LANG", "LC_ALL", "LC_CTYPE", "SHELL", "TERM", "NODE_PATH",
  // 代理与镜像源（企业网络/国内镜像下没有它 server 拉不起来）
  "HTTP_PROXY", "HTTPS_PROXY", "NO_PROXY", "npm_config_registry", "npm_config_proxy",
  "npm_config_https_proxy", "ELECTRON_MIRROR",
];

/** 按白名单从宿主环境挑变量，再叠加配置显式声明的 env（后者优先）。 */
function buildMcpEnv(extra?: Record<string, string>): Record<string, string> {
  const env: Record<string, string> = {};
  for (const key of MCP_ENV_ALLOWLIST) {
    const v = process.env[key];
    if (v !== undefined) env[key] = v;
  }
  if (extra) Object.assign(env, extra);
  return env;
}

/** 解析 shell 命令字符串为 [cmd, ...args]，支持单/双引号包裹的参数 */
function parseCommand(cmd: string): string[] {
  const parts: string[] = [];
  let current = "";
  let inQuote = false;
  let quoteChar = "";

  for (let i = 0; i < cmd.length; i++) {
    const ch = cmd[i];
    if (inQuote) {
      if (ch === quoteChar) {
        inQuote = false;
      } else {
        current += ch;
      }
    } else if (ch === '"' || ch === "'") {
      inQuote = true;
      quoteChar = ch;
    } else if (ch === " " || ch === "\t") {
      if (current) {
        parts.push(current);
        current = "";
      }
    } else {
      current += ch;
    }
  }
  if (current) parts.push(current);
  return parts;
}
