/**
 * 项目与进程工具集
 *
 * 进程类：
 * - background_terminal: 后台启动长运行命令，返回进程 ID
 * - process_kill:        终止后台进程
 * - process_list:        列出后台进程
 *
 * 工程类（自动检测语言/包管理器）：
 * - build / install_deps / test / lint / typecheck / project_detect
 */

import { spawn, execSync } from "child_process";
import type { Tool, ToolContext } from "../types";
import * as path from "path";
import { validateCommand } from "../security/security-manager";
import { guardBashCommand } from "../security/bash-path-guard";
import { WorkspaceAuthorizer } from "../security/workspace-auth";

/** 记录由 background_terminal 启动的后台进程：进程 ID → PID 与启动时间 */
const activeProcesses = new Map<string, { pid: number; startTime: number }>();

/**
 * 通过 bash -c 执行命令并返回 stdout/stderr/退出码。
 *
 * 使用 spawn 流式收集输出，并对 stdout/stderr 做尾部截断，
 * 防止超长输出撑爆上下文（stdout 保留末尾 8000 字符，stderr 2000 字符）。
 *
 * @param command - 要执行的 Shell 命令
 * @param cwd - 工作目录
 * @param timeout - 超时时间（毫秒）
 * @returns 标准输出、标准错误与退出码（异常时为 -1）
 */
/**
 * #171：项目工具族的命令围栏，与 bash-tool 同一条线（此前 build/test/lint/typecheck/install_deps
 * 与 background_terminal 一律 0 校验，等于绕过 bash 围栏的任意 shell 通道）。
 * @returns 拒绝原因；放行时返回 null
 */
function guardProjectCommand(command: string, ctx: ToolContext): string | null {
  const cmdCheck = validateCommand(command);
  if (!cmdCheck.allowed) return cmdCheck.reason || "命令被安全策略拒绝";
  const guard = guardBashCommand(command, ctx.workspacePath, ctx.sessionId);
  if (guard.ok) return null;
  return guard.kind === "protected"
    ? `命令被安全策略拒绝：涉及受保护凭据路径 ${guard.path}（命中 ${guard.pattern}）。`
    : `命令被安全策略拒绝：涉及工作目录外的路径 ${guard.path}，请先在授权卡中批准或设置 MOFORGE_ALLOWED_DIRS。`;
}

/**
 * #171：background_terminal 的工作目录边界（cwd 由模型传入，旧实现完全不校验）。
 * @returns 拒绝原因；放行时返回 null
 */
function guardProjectCwd(cwd: string, ctx: ToolContext): string | null {
  const resolved = path.resolve(cwd);
  const root = path.resolve(ctx.workspacePath);
  if (resolved === root || resolved.startsWith(root + path.sep)) return null;
  const auth = new WorkspaceAuthorizer(ctx.workspacePath, ctx.sessionId);
  if (auth.isAuthorized(resolved)) return null;
  return (
    `进程目录越界被拒绝：cwd ${resolved} 不在工作目录或授权目录内。` +
    `请在授权卡中批准，或设置 MOFORGE_ALLOWED_DIRS，或不传 cwd 以使用当前工作目录。`
  );
}

function runCommand(
  command: string,
  cwd: string,
  timeout: number,
  /** #171：传入则对本命令过一次路径围栏（与 bash-tool 同源规则）；不传＝不做校验 */
  ctx?: ToolContext,
): Promise<{ stdout: string; stderr: string; exitCode: number }> {
  // #171：被拒命令按「退出码 -1 + stderr 说明」返回，调用方原有的 exitCode===0 判定自然落到失败分支
  if (ctx) {
    const reason = guardProjectCommand(command, ctx);
    if (reason) return Promise.resolve({ stdout: "", stderr: reason, exitCode: -1 });
  }
  return new Promise((resolve) => {
    const child = spawn("bash", ["-c", command], {
      cwd,
      timeout,
      env: { ...process.env, FORCE_COLOR: "0" },
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (d: Buffer) => {
      stdout += d.toString();
    });
    child.stderr.on("data", (d: Buffer) => {
      stderr += d.toString();
    });
    child.on("close", (code) =>
      resolve({ stdout: stdout.slice(-8000), stderr: stderr.slice(-2000), exitCode: code ?? -1 }),
    );
    child.on("error", (err) => resolve({ stdout: "", stderr: err.message, exitCode: -1 }));
  });
}

/**
 * background_terminal - 后台启动长运行命令（moderate，需确认）。
 *
 * 以 detached 方式脱离父进程运行（如 dev server、数据库），
 * 立即返回进程 ID 供后续 process_kill / process_list 使用。
 */
export const backgroundTerminalTool: Tool = {
  definition: {
    type: "function",
    function: {
      name: "background_terminal",
      description:
        "在后台启动长时间运行的命令(如开发服务器npm run dev、数据库服务等)。命令立即返回，进程在后台运行。返回进程 ID 供后续查询输出或终止。适合启动 dev server、数据库等需长期运行的进程。",
      parameters: {
        type: "object",
        properties: {
          command: { type: "string", description: "要执行的 Shell 命令" },
          cwd: { type: "string", description: "工作目录，默认项目根目录" },
        },
        required: ["command"],
      },
    },
  },
  riskLevel: "moderate",
  requiresApproval: true,

  handler: async (params, ctx) => {
    const command = params.command as string;
    const cwd = (params.cwd as string) || ctx.workspacePath;
    // #171：cwd 边界 + 命令路径围栏（旧实现两条都没有，可被用来在任意目录跑任意命令）
    const cwdReason = guardProjectCwd(cwd, ctx);
    if (cwdReason) return { success: false, output: "", error: cwdReason };
    const cmdReason = guardProjectCommand(command, ctx);
    if (cmdReason) return { success: false, output: "", error: cmdReason };
    try {
      const child = spawn("bash", ["-c", command], {
        cwd,
        detached: true,
        stdio: "ignore",
        env: { ...process.env, FORCE_COLOR: "0" },
      });
      const id = `proc_${Date.now()}`;
      activeProcesses.set(id, { pid: child.pid!, startTime: Date.now() });
      // detached + unref：让子进程脱离父进程的事件循环，父进程退出时后台进程不会被一起杀死
      child.unref();
      return {
        success: true,
        output: `进程已启动\nID: ${id}\nPID: ${child.pid}\n命令: ${command}`,
      };
    } catch (err: any) {
      return { success: false, output: "", error: err.message };
    }
  },
};

/**
 * process_kill - 终止后台进程（moderate，需确认）。
 *
 * 先向进程组发送 SIGTERM，失败再回退 SIGKILL，并清理注册表记录。
 */
export const processKillTool: Tool = {
  definition: {
    type: "function",
    function: {
      name: "process_kill",
      description: "终止由 background_terminal 启动的后台进程。需传入启动时返回的进程 ID。",
      parameters: {
        type: "object",
        properties: {
          id: { type: "string", description: "启动后台进程时返回的进程 ID" },
        },
        required: ["id"],
      },
    },
  },
  riskLevel: "moderate",
  requiresApproval: true,

  handler: async (params, _ctx) => {
    const id = params.id as string;
    const proc = activeProcesses.get(id);
    if (!proc) return { success: false, output: "", error: `进程 ${id} 未找到` };
    try {
      // 负 PID 表示向「进程组」发信号；因为后台进程以 detached:true 启动，它自己是进程组组长，
      // 用 -pid 才能连同其派生的子进程（如 dev server 拉起的子进程）一起终止，避免留下孤儿进程。
      process.kill(-proc.pid, "SIGTERM");
      activeProcesses.delete(id);
      return { success: true, output: `进程 ${id} (PID ${proc.pid}) 已终止` };
    } catch (err: any) {
      // SIGTERM 优雅终止失败则退化为 SIGKILL 强杀
      try {
        process.kill(proc.pid, "SIGKILL");
      } catch {}
      activeProcesses.delete(id);
      return { success: false, output: "", error: `终止失败: ${err.message}` };
    }
  },
};

/**
 * process_list - 列出所有后台进程（safe）。
 *
 * 展示各后台进程的 PID 与已运行时长。
 */
export const processListTool: Tool = {
  definition: {
    type: "function",
    function: {
      name: "process_list",
      description: "列出所有由 background_terminal 启动的后台进程及其状态。",
      parameters: { type: "object", properties: {}, required: [] },
    },
  },
  riskLevel: "safe",
  requiresApproval: false,

  handler: async (_params, _ctx) => {
    if (activeProcesses.size === 0) return { success: true, output: "无运行中的后台进程" };
    const lines = Array.from(activeProcesses.entries()).map(
      ([id, p]) => `${id}  PID:${p.pid}  运行${Math.round((Date.now() - p.startTime) / 1000)}s`,
    );
    return { success: true, output: `运行中进程:\n${lines.join("\n")}` };
  },
};

/**
 * build - 构建项目（moderate）。
 *
 * 自动检测项目类型（Node/Maven/Gradle/Go/Rust/Python）选择构建命令，
 * 也可通过 custom 参数覆盖。
 */
export const buildTool: Tool = {
  definition: {
    type: "function",
    function: {
      name: "build",
      description:
        "构建当前项目。自动检测项目类型选择构建命令:\n" +
        "- Node.js: npm run build / yarn build\n" +
        "- Java/Maven: mvn compile -q\n" +
        "- Java/Gradle: gradle build -q\n" +
        "- Go: go build ./...\n" +
        "- Rust: cargo build\n" +
        "- Python: python -m compileall .\n" +
        "也可以用 custom 参数指定自定义构建命令。",
      parameters: {
        type: "object",
        properties: {
          custom: { type: "string", description: "自定义构建命令，覆盖自动检测" },
        },
      required: [],
      },
    },
  },
  riskLevel: "moderate",
  requiresApproval: false,

  handler: async (params, ctx) => {
    const cwd = ctx.workspacePath;
    const custom = params.custom as string | undefined;
    if (custom) {
      const r = await runCommand(custom, cwd, 120000, ctx);
      return {
        success: r.exitCode === 0,
        output: r.stdout || r.stderr,
        error: r.exitCode !== 0 ? r.stderr : undefined,
      };
    }
    // Auto-detect build command
    const fs = await import("fs");
    const pkgJson = fs.existsSync(`${cwd}/package.json`);
    const pomXml = fs.existsSync(`${cwd}/pom.xml`);
    const buildGradle =
      fs.existsSync(`${cwd}/build.gradle`) || fs.existsSync(`${cwd}/build.gradle.kts`);
    const goMod = fs.existsSync(`${cwd}/go.mod`);
    const cargoToml = fs.existsSync(`${cwd}/Cargo.toml`);

    let cmd: string;
    if (pkgJson) {
      const raw = fs.readFileSync(`${cwd}/package.json`, "utf-8");
      try {
        const pkg = JSON.parse(raw);
        cmd = pkg.scripts?.build
          ? "npm run build"
          : "npm run build 2>/dev/null || npx tsc --noEmit";
      } catch {
        cmd = "npm run build";
      }
    } else if (pomXml) {
      cmd = "mvn compile -q -DskipTests";
    } else if (buildGradle) {
      cmd = "gradle build -x test -q";
    } else if (goMod) {
      cmd = "go build ./...";
    } else if (cargoToml) {
      cmd = "cargo build 2>&1";
    } else {
      return {
        success: false,
        output: "",
        error: "无法自动检测项目类型，请使用 custom 参数指定构建命令",
      };
    }

    const r = await runCommand(cmd, cwd, 120000, ctx);
    return {
      success: r.exitCode === 0,
      output: r.stdout || r.stderr,
      error: r.exitCode !== 0 ? r.stderr : undefined,
    };
  },
};

/**
 * install_deps - 安装项目依赖（moderate）。
 *
 * 根据 lock 文件/项目配置自动选择包管理器与安装命令，
 * 支持 global 全局安装与 packages 指定包名。
 */
export const installDepsTool: Tool = {
  definition: {
    type: "function",
    function: {
      name: "install_deps",
      description:
        "安装项目依赖。自动检测包管理器:\n" +
        "- Node.js: npm install / yarn install / pnpm install (检测 lock 文件)\n" +
        "- Python: pip install -r requirements.txt\n" +
        "- Java/Maven: mvn dependency:resolve\n" +
        "- Go: go mod download\n" +
        "- Rust: cargo fetch\n" +
        "支持 global 参数全局安装。非交互模式自动添加对应 flag (-y/--yes)。",
      parameters: {
        type: "object",
        properties: {
          global: {
            type: "boolean",
            description: "是否全局安装 (npm install -g / pip install --break-system-packages)",
          },
          packages: {
            type: "string",
            description: "要安装的包名(空格分隔)，为空则安装项目全部依赖",
          },
        },
      required: [],
      },
    },
  },
  riskLevel: "moderate",
  requiresApproval: false,

  handler: async (params, ctx) => {
    const cwd = ctx.workspacePath;
    const global = params.global as boolean;
    const pkgs = params.packages as string | undefined;
    const fs = await import("fs");

    let cmd: string;
    if (fs.existsSync(`${cwd}/pnpm-lock.yaml`)) {
      cmd = global ? `pnpm add -g ${pkgs || ""}` : pkgs ? `pnpm add ${pkgs}` : "pnpm install";
    } else if (fs.existsSync(`${cwd}/yarn.lock`)) {
      cmd = global ? `yarn global add ${pkgs || ""}` : pkgs ? `yarn add ${pkgs}` : "yarn install";
    } else if (fs.existsSync(`${cwd}/package.json`)) {
      cmd = global
        ? `DEBIAN_FRONTEND=noninteractive npm install -g ${pkgs || ""}`
        : pkgs
          ? `npm install ${pkgs}`
          : "npm install";
    } else if (fs.existsSync(`${cwd}/requirements.txt`) || fs.existsSync(`${cwd}/setup.py`)) {
      cmd = global
        ? `pip3 install --break-system-packages ${pkgs || ""}`
        : "pip3 install --break-system-packages -r requirements.txt";
    } else if (fs.existsSync(`${cwd}/pom.xml`)) {
      cmd = "mvn dependency:resolve -q";
    } else if (fs.existsSync(`${cwd}/go.mod`)) {
      cmd = "go mod download";
    } else if (fs.existsSync(`${cwd}/Cargo.toml`)) {
      cmd = "cargo fetch";
    } else {
      return { success: false, output: "", error: "无法检测项目类型" };
    }

    const r = await runCommand(cmd, cwd, 120000, ctx);
    return {
      success: r.exitCode === 0,
      output: r.stdout || r.stderr,
      error: r.exitCode !== 0 ? r.stderr : undefined,
    };
  },
};

/**
 * test - 运行项目测试（safe）。
 *
 * 自动检测测试框架（jest/vitest/maven/go test/cargo test/pytest 等），
 * 支持 filter 筛选指定文件或用例。
 */
export const testTool: Tool = {
  definition: {
    type: "function",
    function: {
      name: "test",
      description:
        "运行项目测试。自动检测测试框架:\n" +
        "- Node.js: npm test / npx jest / npx vitest\n" +
        "- Java/Maven: mvn test\n" +
        "- Go: go test ./...\n" +
        "- Rust: cargo test\n" +
        "- Python: python -m pytest / python -m unittest\n" +
        "支持 filter 参数运行指定测试文件或用例。",
      parameters: {
        type: "object",
        properties: {
          filter: { type: "string", description: "测试筛选: 文件路径 或 测试用例名(如 UserTest)" },
        },
      required: [],
      },
    },
  },
  riskLevel: "safe",
  requiresApproval: false,

  handler: async (params, ctx) => {
    const cwd = ctx.workspacePath;
    const filter = params.filter as string | undefined;
    const fs = await import("fs");

    let cmd: string;
    if (fs.existsSync(`${cwd}/package.json`)) {
      const raw = fs.readFileSync(`${cwd}/package.json`, "utf-8");
      try {
        const pkg = JSON.parse(raw);
        cmd = pkg.scripts?.test
          ? "npm test"
          : 'npx vitest run 2>/dev/null || npx jest --no-coverage 2>/dev/null || echo "no test framework found"';
      } catch {
        cmd = "npm test";
      }
    } else if (fs.existsSync(`${cwd}/pom.xml`)) {
      cmd = filter ? `mvn test -Dtest=${filter} -q` : "mvn test -q";
    } else if (fs.existsSync(`${cwd}/go.mod`)) {
      cmd = filter ? `go test -run ${filter} ./...` : "go test ./...";
    } else if (fs.existsSync(`${cwd}/Cargo.toml`)) {
      cmd = filter ? `cargo test ${filter}` : "cargo test";
    } else {
      cmd = filter
        ? `python -m pytest ${filter} -q 2>/dev/null || python -m unittest ${filter} 2>/dev/null`
        : "python -m pytest -q 2>/dev/null || python -m unittest discover -q 2>/dev/null";
    }

    const r = await runCommand(cmd, cwd, 120000, ctx);
    return {
      success: r.exitCode === 0,
      output: r.stdout || r.stderr,
      error: r.exitCode !== 0 ? r.stderr : undefined,
    };
  },
};

/**
 * lint - 运行代码检查（safe）。
 *
 * 自动检测 linter（eslint/checkstyle/golangci-lint/ruff 等），
 * 返回诊断信息（文件、行号、级别、消息）。
 */
export const lintTool: Tool = {
  definition: {
    type: "function",
    function: {
      name: "lint",
      description:
        "运行代码检查(Lint)。自动检测 linter:\n" +
        "- Node.js: npx eslint / next lint\n" +
        "- Java: mvn checkstyle:check 或 mvn spotless:check\n" +
        "- Python: ruff check / flake8\n" +
        "- Go: golangci-lint run\n" +
        "- Rust: cargo clippy\n" +
        "返回诊断信息列表(文件、行号、级别、消息)。",
      parameters: {
        type: "object",
        properties: {
          path: { type: "string", description: "限定检查的文件或目录，默认为整个项目" },
        },
      required: [],
      },
    },
  },
  riskLevel: "safe",
  requiresApproval: false,

  handler: async (params, ctx) => {
    const cwd = ctx.workspacePath;
    const target = (params.path as string) || ".";
    const fs = await import("fs");

    let cmd: string;
    if (fs.existsSync(`${cwd}/package.json`)) {
      cmd = `npx eslint ${target} --format compact 2>/dev/null || npx next lint ${target} 2>/dev/null || echo "no linter configured"`;
    } else if (fs.existsSync(`${cwd}/pom.xml`)) {
      cmd = `mvn checkstyle:check -q 2>/dev/null || mvn spotless:check -q 2>/dev/null || echo "no linter configured"`;
    } else if (fs.existsSync(`${cwd}/go.mod`)) {
      cmd = `golangci-lint run ${target} 2>/dev/null || echo "golangci-lint not installed"`;
    } else if (fs.existsSync(`${cwd}/Cargo.toml`)) {
      cmd = `cargo clippy -- -D warnings 2>&1`;
    } else {
      cmd = `ruff check ${target} 2>/dev/null || flake8 ${target} 2>/dev/null || echo "no linter configured"`;
    }

    const r = await runCommand(cmd, cwd, 60000, ctx);
    return {
      success: r.exitCode === 0,
      output: r.stdout || r.stderr || "无 lint 问题",
      error: r.exitCode !== 0 ? r.stderr : undefined,
    };
  },
};

/**
 * typecheck - 运行类型检查（safe）。
 *
 * 自动检测类型检查器（tsc/mypy/go vet 等），返回类型错误列表。
 */
export const typecheckTool: Tool = {
  definition: {
    type: "function",
    function: {
      name: "typecheck",
      description:
        "运行类型检查。自动检测类型检查器:\n" +
        "- TypeScript: npx tsc --noEmit\n" +
        "- Python: mypy .\n" +
        "- Java: mvn compile (隐式类型检查)\n" +
        "- Go: go vet ./...\n" +
        "返回类型错误列表。",
      parameters: {
        type: "object",
        properties: {},
      required: [],
      },
    },
  },
  riskLevel: "safe",
  requiresApproval: false,

  handler: async (_params, ctx) => {
    const cwd = ctx.workspacePath;
    const fs = await import("fs");

    let cmd: string;
    if (fs.existsSync(`${cwd}/tsconfig.json`)) {
      cmd = "npx tsc --noEmit 2>&1";
    } else if (fs.existsSync(`${cwd}/package.json`)) {
      cmd =
        'npx tsc --noEmit 2>/dev/null || npx vue-tsc --noEmit 2>/dev/null || echo "no TypeScript config"';
    } else if (fs.existsSync(`${cwd}/go.mod`)) {
      cmd = "go vet ./... 2>&1";
    } else {
      cmd = 'mypy . 2>/dev/null || echo "no type checker configured"';
    }

    const r = await runCommand(cmd, cwd, 60000, ctx);
    return {
      success: r.exitCode === 0,
      output: r.stdout || r.stderr || "无类型错误",
      error: r.exitCode !== 0 ? r.stderr : undefined,
    };
  },
};

/**
 * project_detect - 检测项目技术栈（safe）。
 *
 * 扫描常见配置文件（package.json/pom.xml/go.mod/Cargo.toml 等），
 * 返回语言、框架、包管理器与可用脚本等信息，建议 Agent 在操作前先调用。
 */
export const projectDetectTool: Tool = {
  definition: {
    type: "function",
    function: {
      name: "project_detect",
      description:
        "检测当前项目类型、框架、包管理器和可用命令。返回项目的完整技术栈信息，包括语言、构建工具、测试框架、linter 和可用的 npm/scripts。在开始任何操作前应先调用此工具了解项目配置。",
      parameters: { type: "object", properties: {}, required: [] },
    },
  },
  riskLevel: "safe",
  requiresApproval: false,

  handler: async (_params, ctx) => {
    const cwd = ctx.workspacePath;
    const fs = await import("fs");
    const info: string[] = [];

    if (fs.existsSync(`${cwd}/package.json`)) {
      try {
        const pkg = JSON.parse(fs.readFileSync(`${cwd}/package.json`, "utf-8"));
        info.push(`类型: Node.js`);
        info.push(`名称: ${pkg.name || "unknown"}`);
        const deps = { ...pkg.dependencies, ...pkg.devDependencies };
        const frameworks: string[] = [];
        if (deps.next) frameworks.push("Next.js");
        if (deps.react) frameworks.push("React");
        if (deps.vue) frameworks.push("Vue");
        if (deps["@angular/core"]) frameworks.push("Angular");
        if (deps.svelte || deps["@sveltejs/kit"]) frameworks.push("Svelte");
        if (deps.express) frameworks.push("Express");
        if (deps.fastify) frameworks.push("Fastify");
        if (deps.vite) frameworks.push("Vite");
        if (deps.webpack) frameworks.push("Webpack");
        if (deps.typescript || deps["@types/node"]) frameworks.push("TypeScript");
        if (deps.tailwindcss) frameworks.push("Tailwind");
        if (deps.pinia) frameworks.push("Pinia");
        if (frameworks.length > 0) info.push(`框架: ${frameworks.join(", ")}`);

        const scripts = Object.keys(pkg.scripts || {}).filter((s) =>
          ["dev", "build", "start", "test", "lint", "typecheck", "serve", "preview"].includes(s),
        );
        if (scripts.length > 0) info.push(`可用脚本: ${scripts.join(", ")}`);

        if (fs.existsSync(`${cwd}/pnpm-lock.yaml`)) info.push("包管理器: pnpm");
        else if (fs.existsSync(`${cwd}/yarn.lock`)) info.push("包管理器: yarn");
        else info.push("包管理器: npm");
      } catch {
        info.push("类型: Node.js (package.json 解析失败)");
      }
    }

    if (fs.existsSync(`${cwd}/pom.xml`)) {
      info.push("类型: Java/Maven");
      try {
        const raw = fs.readFileSync(`${cwd}/pom.xml`, "utf-8");
        const nameMatch = raw.match(/<artifactId>([^<]+)<\/artifactId>/);
        if (nameMatch) info.push(`名称: ${nameMatch[1]}`);
        if (raw.includes("spring-boot")) info.push("框架: Spring Boot");
        if (raw.includes("quarkus")) info.push("框架: Quarkus");
      } catch {}
    }

    if (fs.existsSync(`${cwd}/build.gradle`) || fs.existsSync(`${cwd}/build.gradle.kts`))
      info.push("类型: Java/Gradle");

    if (fs.existsSync(`${cwd}/go.mod`)) {
      info.push("类型: Go");
      try {
        const raw = fs.readFileSync(`${cwd}/go.mod`, "utf-8");
        const modMatch = raw.match(/module\s+(\S+)/);
        if (modMatch) info.push(`模块: ${modMatch[1]}`);
      } catch {}
    }

    if (fs.existsSync(`${cwd}/Cargo.toml`)) {
      info.push("类型: Rust");
      try {
        const raw = fs.readFileSync(`${cwd}/Cargo.toml`, "utf-8");
        const nameMatch = raw.match(/name\s*=\s*"([^"]+)"/);
        if (nameMatch) info.push(`名称: ${nameMatch[1]}`);
      } catch {}
    }

    if (fs.existsSync(`${cwd}/setup.py`) || fs.existsSync(`${cwd}/pyproject.toml`))
      info.push("类型: Python");

    if (fs.existsSync(`${cwd}/Gemfile`)) info.push("类型: Ruby");
    if (fs.existsSync(`${cwd}/composer.json`)) info.push("类型: PHP");
    if (fs.existsSync(`${cwd}/Makefile`)) info.push("构建: Makefile 可用");
    if (fs.existsSync(`${cwd}/Dockerfile`)) info.push("容器: Dockerfile 可用");

    if (info.length === 0) info.push("类型: unknown (无已知项目配置文件)");

    return { success: true, output: info.join("\n") };
  },
};

/**
 * 创建进程管理类工具。
 *
 * @returns 进程工具数组（background_terminal / process_kill / process_list）
 */
export function createProcessTools(): Tool[] {
  return [backgroundTerminalTool, processKillTool, processListTool];
}

/**
 * 创建工程类工具。
 *
 * @returns 工程工具数组（build / install_deps / test / lint / typecheck / project_detect）
 */
export function createProjectTools(): Tool[] {
  return [buildTool, installDepsTool, testTool, lintTool, typecheckTool, projectDetectTool];
}
