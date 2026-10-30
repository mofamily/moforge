/**
 * 本地 vendored 类型声明：ws 运行时包（8.x）本身不携带 .d.ts，
 * 而 @types/ws 未被链接进本包的 node_modules（历史 tsc 报 TS7016）。
 *
 * 为避免依赖 install 的链接状态、并防止将来 install 后 @types/ws 与本地声明重复声明冲突，
 * 这里 vendored 仅覆盖 chat-ws.ts 实际用到的 ws API 面（WebSocketServer / WebSocket）。
 * 如需扩展 API，请以 @types/ws 官方声明为准。
 */
declare module "ws" {
  import { EventEmitter } from "events";
  import type { Server, IncomingMessage } from "http";

  export interface WebSocketServerOptions {
    server?: Server;
    path?: string;
    verifyClient?: (
      info: { req: IncomingMessage },
      cb: (res: boolean) => void,
    ) => void;
  }

  export class WebSocketServer extends EventEmitter {
    clients: Set<WebSocket>;
    constructor(options?: WebSocketServerOptions);
    on(event: "connection", listener: (ws: WebSocket, request: IncomingMessage) => void): this;
    on(event: "listening", listener: () => void): this;
    on(event: "error", listener: (err: Error) => void): this;
    on(event: string, listener: (...args: unknown[]) => void): this;
    close(cb?: (err?: Error) => void): void;
  }

  export type RawData = Buffer | ArrayBuffer | Buffer[];

  export class WebSocket extends EventEmitter {
    static readonly OPEN: number;
    static readonly CLOSED: number;
    readyState: number;
    isAlive?: boolean;
    send(data: string): void;
    ping(): void;
    terminate(): void;
    on(event: "message", listener: (data: RawData) => void): this;
    on(
      event: "pong" | "close" | "error",
      listener: (...args: unknown[]) => void,
    ): this;
    on(event: string, listener: (...args: unknown[]) => void): this;
  }
}
