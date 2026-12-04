// 创建时间：2026-11-10 01:41:03 · #216 后端子进程托管：dev fork 系统 node / 打包 utilityProcess，PORT=0 + 就绪 IPC
import { fork } from "node:child_process";
import path from "node:path";
import { utilityProcess } from "electron";

export interface ServerHandle {
  port: number;
  kill: () => void;
}

interface StartOptions {
  packaged: boolean;
  appPath: string;
  staticDir: string;
  onUnexpectedExit: (code: number | null) => void;
}

interface ReadyMessage {
  type: string;
  port?: number;
}

/**
 * 启动现有 Express+WS 后端并等待就绪消息（moforge-server-ready）。
 * 打包态用 utilityProcess（Electron ABI，原生模块已 rebuild）；
 * 开发/本地生产态用系统 node fork（Node ABI，无需 rebuild）。
 */
export function startServer(opts: StartOptions): Promise<ServerHandle> {
  const entry = opts.packaged
    ? path.join(opts.appPath, "server", "index.js")
    : path.resolve(__dirname, "..", "..", "web", "server", "dist", "index.js");
  const env = {
    ...process.env,
    PORT: "0",
    HOST: "127.0.0.1",
    MOFORGE_STATIC_DIR: opts.staticDir,
    AI_TOOL_STATIC_DIR: opts.staticDir, // 旧名兼容：防旧 server dist 未重建时收不到静态目录
    // 自定义数据目录是隔离运行；不得让它覆盖家人的真实 registry 分片。
    MOFORGE_REGISTRY: (process.env.MOFORGE_DATA_DIR ?? process.env.MOFANG_DATA_DIR)
      ? "0"
      : (process.env.MOFORGE_REGISTRY ?? process.env.MOFANG_REGISTRY ?? "1"),
  };

  return new Promise<ServerHandle>((resolve, reject) => {
    let settled = false;
    let childProc: { kill: () => void } | null = null;
    const fail = (err: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      childProc?.kill();
      reject(err);
    };
    const timer = setTimeout(() => fail(new Error("后端 30s 内未就绪")), 30_000);

    const onReady = (msg: ReadyMessage) => {
      if (settled || msg?.type !== "moforge-server-ready" || typeof msg.port !== "number") return;
      settled = true;
      clearTimeout(timer);
      resolve({ port: msg.port, kill: () => childProc?.kill() });
    };
    const onExit = (code: number | null) => {
      if (!settled) {
        fail(new Error(`后端进程提前退出（code=${code}）`));
        return;
      }
      opts.onUnexpectedExit(code);
    };

    if (opts.packaged) {
      const child = utilityProcess.fork(entry, [], { env, serviceName: "moforge-server" });
      childProc = child;
      child.on("message", onReady);
      child.on("exit", onExit);
    } else {
      const child = fork(entry, [], {
        env,
        execPath: "node",
        stdio: ["inherit", "inherit", "inherit", "ipc"],
      });
      childProc = child;
      child.on("message", onReady);
      child.on("error", (err) => fail(err));
      child.on("exit", onExit);
    }
  });
}