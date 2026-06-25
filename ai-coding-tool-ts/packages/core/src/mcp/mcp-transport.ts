/**
 * MCP Stdio Transport
 *
 * 通过子进程 stdio 与 MCP 服务器通信，使用 JSON-RPC 2.0 消息格式。
 *
 * 消息格式: Content-Type: application/json\r\n\r\n{json}\n
 *
 * 每个请求/响应对通过 id 字段匹配。
 */

import { spawn, ChildProcess } from 'child_process';
import type { JsonRpcRequest, JsonRpcResponse, JsonRpcNotification, JsonRpcMessage } from './mcp-types';

const JSON_RPC_VERSION = '2.0';

export class McpStdioTransport {
  private proc: ChildProcess | null = null;
  private requestId = 0;
  private pending: Map<number, { resolve: (r: JsonRpcResponse) => void; reject: (e: Error) => void }> = new Map();
  private buffer = '';
  private notificationHandler?: (msg: JsonRpcNotification) => void;

  /** 启动子进程并建立 stdio 通信 */
  async start(command: string): Promise<void> {
    const parts = parseCommand(command);
    const cmd = parts[0];
    const args = parts.slice(1);

    this.proc = spawn(cmd, args, {
      stdio: ['pipe', 'pipe', 'pipe'],
      env: { ...process.env },
    });

    this.proc.stdout?.on('data', (chunk: Buffer) => this.handleData(chunk.toString()));
    this.proc.stderr?.on('data', (chunk: Buffer) => this.log('stderr', chunk.toString()));
    this.proc.on('error', (err) => this.log('error', err.message));
    this.proc.on('exit', (code) => {
      if (code !== 0) this.log('exit', `process exited with code ${code}`);
    });

    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('MCP start timeout')), 10000);
      this.proc!.on('spawn', () => { clearTimeout(timeout); resolve(); });
    });
  }

  /** 注册通知处理器 (用于处理服务器主动推送的消息) */
  onNotification(handler: (msg: JsonRpcNotification) => void): void {
    this.notificationHandler = handler;
  }

  /** 发送 JSON-RPC 请求并等待响应 */
  async request(method: string, params?: Record<string, unknown>): Promise<JsonRpcResponse> {
    if (!this.proc?.stdin) throw new Error('Transport not started');

    const id = ++this.requestId;
    const req: JsonRpcRequest = { jsonrpc: JSON_RPC_VERSION, id, method, params };

    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`MCP request "${method}" (id=${id}) timed out`));
      }, 30000);

      this.pending.set(id, {
        resolve: (r: JsonRpcResponse) => { clearTimeout(timeout); resolve(r); },
        reject: (e: Error) => { clearTimeout(timeout); reject(e); },
      });

      const payload = JSON.stringify(req);
      const frame = `Content-Type: application/json\r\n\r\n${payload}\n`;
      this.proc!.stdin!.write(frame);
    });
  }

  /** 停止传输并清理 */
  async stop(): Promise<void> {
    try { this.proc?.stdin?.end(); } catch { }
    try { this.proc?.kill(); } catch { }
    this.proc = null;
    // 拒绝所有 pending 请求
    for (const [id, { reject }] of this.pending) {
      reject(new Error(`MCP transport stopped while request id=${id} was pending`));
    }
    this.pending.clear();
  }

  // ---- 数据解析 ----

  private handleData(data: string): void {
    this.buffer += data;
    // 解析以 \n 分隔的完整帧
    while (true) {
      const headerEnd = this.buffer.indexOf('\r\n\r\n');
      if (headerEnd === -1) break;

      const bodyStart = headerEnd + 4;
      const bodyEnd = this.buffer.indexOf('\n', bodyStart);
      if (bodyEnd === -1) break;

      const body = this.buffer.substring(bodyStart, bodyEnd);
      this.buffer = this.buffer.substring(bodyEnd + 1);

      try {
        const msg = JSON.parse(body) as JsonRpcMessage;
        this.dispatch(msg);
      } catch {
        this.log('parse', `failed to parse: ${body.slice(0, 200)}`);
      }
    }
  }

  private dispatch(msg: JsonRpcMessage): void {
    if ('id' in msg && 'result' in msg) {
      // 成功响应
      const pending = this.pending.get(msg.id);
      if (pending) {
        this.pending.delete(msg.id);
        pending.resolve(msg as JsonRpcResponse);
      }
    } else if ('id' in msg && 'error' in msg) {
      // 错误响应
      const pending = this.pending.get(msg.id);
      if (pending) {
        this.pending.delete(msg.id);
        pending.resolve(msg as JsonRpcResponse); // caller 检查 error 字段
      }
    } else if ('method' in msg && !('id' in msg)) {
      // 通知 (服务端推送)
      this.notificationHandler?.(msg as JsonRpcNotification);
    }
  }

  private log(tag: string, message: string): void {
    // 静默日志，避免污染 stdout
  }
}

/** 解析 shell 命令字符串为 [cmd, ...args] */
function parseCommand(cmd: string): string[] {
  const parts: string[] = [];
  let current = '';
  let inQuote = false;
  let quoteChar = '';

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
    } else if (ch === ' ' || ch === '\t') {
      if (current) { parts.push(current); current = ''; }
    } else {
      current += ch;
    }
  }
  if (current) parts.push(current);
  return parts;
}
