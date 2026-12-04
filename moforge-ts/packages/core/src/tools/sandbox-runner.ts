/**
 * 沙盒执行隔离运行器（功能 C：执行沙盒 / LangChain 式沙盒环境）
 *
 * 设计原则：沙盒**不绑定 Docker**。提供多种后端，按 `executionMode` 选择：
 *   - policy（默认）：宿主直接跑，套用 sandbox.ts 的策略约束（cwd 收监 + 网络出口白名单 + 超时）。
 *     无需 Docker / VM，跨平台可用（含 Windows）。等价于 Deno/Node 的「权限策略沙盒」。
 *   - os（Linux）：用 bubblewrap 做进程级隔离（ro-bind 根 + 仅 workspace 可写 + 收监 PID），
 *     不依赖 Docker / 容器。Windows/macOS 上不可用——此时**明确报错，不静默降级到 policy**
 *     （bash-tool 在 backendAvailable 为假时直接返回错误；静默退回会让用户误以为已被隔离）。
 *   - docker（可选强隔离）：Docker 容器 per-session（create/exec/destroy），宿主零暴露。
 *   - windows-sandbox / microvm：设计为更强隔离档（Windows 轻量 VM / Firecracker 微虚机），待实现。
 *
 * 失败即重建：隔离后端异常 / 超时 / 非零退出时由调用方 destroy + 重建（用户设想的「删除虚机重新创建」）。
 * 本模块是「执行隔离」层，与 sandbox.ts 的「策略约束」互补，不替代三层防护（凭据过滤 / 命令路径防护 / HITL 门）。
 */
import type { SandboxMode, SandboxExecOptions, SandboxExecResult, SandboxBackend } from "./sandbox-runner-types";
export type { SandboxMode, SandboxExecOptions, SandboxExecResult, SandboxBackend } from "./sandbox-runner-types";

import * as path from "path";
import { spawn } from "child_process";




const DEFAULT_IMAGE = "node:20-bookworm";

/** 探活：指定后端在当前平台是否可用 */
export async function backendAvailable(mode: SandboxMode): Promise<boolean> {
  if (mode === "policy") return true;
  if (mode === "docker") return dockerAvailable();
  if (mode === "os") return osSandboxAvailable();
  // windows-sandbox / microvm 尚未实现
  return false;
}

/** 探活：Docker 是否可用（docker info 能跑通） */
export async function dockerAvailable(): Promise<boolean> {
  return new Promise<boolean>((resolve) => {
    const p = spawn("docker", ["info"], { stdio: ["ignore", "ignore", "ignore"] });
    p.on("error", () => resolve(false));
    p.on("close", (code) => resolve(code === 0));
  });
}

/**
 * 探测宿主 OS 是否具备 bubblewrap(bwrap) 沙盒能力（仅 Linux 可用）。
 * @returns 当前平台为 Linux 且 bwrap --version 可执行则为 true
 */
async function osSandboxAvailable(): Promise<boolean> {
  if (process.platform !== "linux") return false;
  return new Promise<boolean>((resolve) => {
    const p = spawn("bwrap", ["--version"], { stdio: "ignore" });
    p.on("error", () => resolve(false));
    p.on("close", (c) => resolve(c === 0));
  });
}

/**
 * 沙盒后端接口：所有隔离实现（docker / os / 未来的 windows-sandbox / microvm）统一实现它。
 * bash-tool 在 policy 模式下不进入本模块，直接用宿主 spawn。
 */

/**
 * 通用执行：spawn 目标程序，命令经 **stdin** 注入（规避 `sh -c "<cmd>"` 的引号转义灾难），
 * 流式收集 stdout/stderr，超 maxOutputBytes 截断并 kill，超时 kill。
 */
function runCaptured(
  cmd: string,
  args: string[],
  stdinCmd: string,
  opts: { timeoutSec: number; maxOutputBytes: number },
): Promise<SandboxExecResult> {
  return new Promise<SandboxExecResult>((resolve) => {
    const child = spawn(cmd, args, { stdio: ["pipe", "pipe", "pipe"] });
    let output = "";
    let errorOutput = "";
    let timedOut = false;

    child.stdin?.write(stdinCmd + "\n");
    child.stdin?.end();

    child.stdout?.on("data", (d: Buffer) => {
      output += d.toString();
      if (output.length > opts.maxOutputBytes) {
        output = output.slice(0, opts.maxOutputBytes) + `\n... (输出已截断，共 ${opts.maxOutputBytes} 字符)`;
        child.kill();
      }
    });
    child.stderr?.on("data", (d: Buffer) => {
      errorOutput += d.toString();
    });
    child.on("close", (code) => {
      if (timedOut) return;
      const parts: string[] = [];
      if (output) parts.push(output.trim());
      if (errorOutput) parts.push(`[stderr]\n${errorOutput.trim()}`);
      resolve({
        success: code === 0,
        output: parts.join("\n\n") || "(命令执行完成，无输出)",
        exitCode: code,
      });
    });
    child.on("error", (err) => {
      resolve({ success: false, output: "", error: `沙盒命令执行失败: ${err.message}`, exitCode: null });
    });
    setTimeout(() => {
      if (!child.killed) {
        timedOut = true;
        child.kill();
        resolve({
          success: false,
          output: output.trim(),
          error: `沙盒命令执行超时 (${opts.timeoutSec} 秒)`,
          exitCode: null,
        });
      }
    }, opts.timeoutSec * 1000);
  });
}

// ---------------- Docker 后端（可选强隔离） ----------------

/**
 * Docker per-session 沙盒：跨多条命令复用同一容器（避免高频短命令反复 create/rm 的开销）。
 */
export class DockerBackend implements SandboxBackend {
  private id: string | null = null;

  private constructor(private readonly workspacePath: string, private readonly image: string) {}

  static async create(workspacePath: string, image: string = DEFAULT_IMAGE): Promise<DockerBackend> {
    const runner = new DockerBackend(workspacePath, image);
    await runner.recreate();
    return runner;
  }

  private async recreate(): Promise<void> {
    if (this.id) {
      await this.runDocker(["rm", "-f", this.id]).catch(() => undefined);
      this.id = null;
    }
    const absWs = path.resolve(this.workspacePath);
    const out = await this.runDockerCapture([
      "create",
      "-v",
      `${absWs}:/work`,
      "-w",
      "/work",
      "--name",
      `moforge-sandbox-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
      this.image,
    ]);
    this.id = out.trim();
    if (!this.id) throw new Error("docker create 未返回容器 ID");
  }

  async exec(command: string, opts: SandboxExecOptions = {}): Promise<SandboxExecResult> {
    if (!this.id) await this.recreate();
    // await 后 TS 无法再收窄 this.id 为 string，取出局部常量避免把可能为 null 的 id 传入 runCaptured
    const id = this.id;
    if (!id) throw new Error("docker 容器不可用（create 未返回容器 ID）");
    return runCaptured(
      "docker",
      ["exec", "-i", id, "sh"],
      command,
      { timeoutSec: opts.timeoutSec ?? 120, maxOutputBytes: opts.maxOutputBytes ?? 50000 },
    );
  }

  async destroy(): Promise<void> {
    if (this.id) {
      await this.runDocker(["rm", "-f", this.id]).catch(() => undefined);
      this.id = null;
    }
  }

  private runDocker(args: string[]): Promise<void> {
    return new Promise((resolve, reject) => {
      const p = spawn("docker", args, { stdio: "ignore" });
      p.on("error", reject);
      p.on("close", (c) => (c === 0 ? resolve() : reject(new Error(`docker ${args[0]} 退出码 ${c}`))));
    });
  }

  private runDockerCapture(args: string[]): Promise<string> {
    return new Promise((resolve, reject) => {
      const p = spawn("docker", args, { stdio: ["ignore", "pipe", "pipe"] });
      let out = "";
      let err = "";
      p.stdout?.on("data", (d: Buffer) => (out += d.toString()));
      p.stderr?.on("data", (d: Buffer) => (err += d.toString()));
      p.on("error", reject);
      p.on("close", (c) => (c === 0 ? resolve(out) : reject(new Error(err || `docker ${args[0]} 退出码 ${c}`))));
    });
  }
}

// ---------------- OS 后端（bubblewrap，Linux，无需 Docker） ----------------

/**
 * OS 进程级沙盒（当前仅 Linux / bubblewrap）：
 *   - 整个根只读 ro-bind，仅 workspace 可写 → postinstall 无法改系统、无法写其他目录；
 *   - 收监 PID 命名空间 → 子进程逃逸受限。
 * 网络不在此层强隔离；网络出口白名单由 sandbox.ts 的策略层（bash-tool 执行前）统一校验。
 * Windows/macOS 上 bubblewrap 不可用，调用方会收到明确错误并需自行改配 policy 或 docker。
 */
class OsBackend implements SandboxBackend {
  constructor(private readonly workspacePath: string) {}

  async exec(command: string, opts: SandboxExecOptions = {}): Promise<SandboxExecResult> {
    if (process.platform !== "linux") {
      return {
        success: false,
        output: "",
        error: "os 沙盒后端当前仅实现 Linux(bubblewrap)；Windows/macOS 请改用 policy 或 docker",
        exitCode: null,
      };
    }
    const ws = path.resolve(this.workspacePath);
    const args = [
      "--ro-bind", "/", "/",
      "--bind", ws, ws,
      "--dev", "/dev",
      "--proc", "/proc",
      "--tmpfs", "/tmp",
      "--unshare-pid",
      "--die-with-parent",
      "sh",
    ];
    return runCaptured("bwrap", args, command, {
      timeoutSec: opts.timeoutSec ?? 120,
      maxOutputBytes: opts.maxOutputBytes ?? 50000,
    });
  }
}

// ---------------- 工厂 ----------------

export async function createSandboxBackend(
  mode: SandboxMode,
  workspacePath: string,
  opts: SandboxExecOptions = {},
): Promise<SandboxBackend> {
  switch (mode) {
    case "docker":
      return DockerBackend.create(workspacePath, opts.image ?? DEFAULT_IMAGE);
    case "os":
      return new OsBackend(workspacePath);
    case "policy":
      throw new Error("policy 模式由 bash-tool 宿主执行，不应进入 createSandboxBackend");
    case "windows-sandbox":
    case "microvm":
    default:
      throw new Error(`沙盒后端未实现或不可用: ${mode}`);
  }
}

/**
 * 一次性封装：创建后端 → 执行 → 销毁（无论成败都在 finally 里销毁，呼应「跑挂即销毁重建」）。
 * mode 必须是非 policy 的隔离后端（docker / os）。
 */
export async function runInSandbox(
  command: string,
  workspacePath: string,
  opts: SandboxExecOptions = {},
): Promise<SandboxExecResult> {
  const mode = opts.mode ?? "docker";
  if (mode === "policy") {
    throw new Error("runInSandbox 不应以 policy 模式调用");
  }
  const backend = await createSandboxBackend(mode, workspacePath, opts);
  try {
    return await backend.exec(command, opts);
  } finally {
    if (backend.destroy) await backend.destroy();
  }
}

