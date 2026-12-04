/**
 * Bash 命令执行工具
 *
 * 允许 AI Agent 执行 Shell 命令。
 * 这是 AI 编程工具最强大的能力之一，也是最危险的。
 *
 * 安全措施：
 * 1. 命令黑名单（禁止 rm -rf、shutdown 等危险命令）
 * 2. 超时控制（默认 120 秒，防止命令卡死）
 * 3. 工作目录限制（命令在项目目录中执行）
 * 4. 输出截断（防止超长输出撑爆上下文窗口）
 *
 * 类比：类似 CI/CD 中的 script 步骤，但有安全防护。
 */

import { spawn } from "child_process";
import type { Tool, ToolContext, ToolResult } from "../types";
import { evaluateBashSandbox, loadSandboxConfig } from "./sandbox";
import { runInSandbox, backendAvailable } from "./sandbox-runner";
import { validateCommand } from "../security/security-manager";
import { guardBashCommand } from "../security/bash-path-guard";

/**
 * 危险命令黑名单。
 *
 * 这些命令模式如果出现在执行的命令中，将被拒绝执行。
 * 这是安全的第一道防线，防止 LLM 被诱导执行危险操作。
 *
 * 注意：黑名单只是基础防护，更严格的安全控制需要沙箱机制（Phase 3+）。
 */
const BLOCKED_PATTERNS = [
  /rm\s+-rf\s+\//,
  /rm\s+-rf\s+\~/,
  /shutdown/,
  /reboot/,
  /mkfs/,
  /dd\s+if=/,
  /chmod\s+777/,
  />\s*\/dev\/sda/,
  /:\(\)\s*\{/,
  /wget.*\|\s*sh/,
  /curl.*\|\s*sh/,
  /ssh\s+-[LRD]\s/,
  /ssh\s+.*\s+-[LRD]\s/,
  /socat\s+.*tcp/i,
  /ncat\s+.*--proxy/i,
  /frpc\s/,
  /frps\s/,
  /ngrok\s/,
  /cloudflared\s+tunnel/,
  /chisel\s+(server|client)/,
  /iptables\s/,
];

/** Safe command patterns that don't need user approval */
const SAFE_COMMAND_PATTERNS = [
  /^ls(\s|$)/,
  /^cat\s/,
  /^head\s/,
  /^tail\s/,
  /^find\s/,
  /^grep\s/,
  /^egrep\s/,
  /^echo\s/,
  /^mkdir\s/,
  /^pwd/,
  /^which\s/,
  /^wc\s/,
  /^sort/,
  /^uniq\s/,
  /^tree/,
  /^file\s/,
  /^stat\s/,
  /^df/,
  /^du\s/,
  /^free/,
  /^ps/,
  /^whoami/,
  /^hostname/,
  /^date/,
  /^uname/,
  /^env/,
  /^printenv/,
  /^id/,
  /^type\s/,
  /^true/,
  /^false/,
  /^yes/,
  /^basename/,
  /^dirname/,
  /^realpath/,
  /^readlink/,
  /^cp\s/,
  /^mv\s/,
  /^touch\s/,
  /^ln\s/,
  /^tee\s/,
  /^cut\s/,
  /^tr\s/,
  /^expr\s/,
  /^test\s/,
  /^sed\s/,
  /^awk\s/,
  /^xargs\s/,
  /^tar\s/,
  /^gzip/,
  /^gunzip/,
  /^zip/,
  /^unzip/,
  /^diff\s/,
  /^npm\s/,
  /^npx\s/,
  /^pnpm\s/,
  /^yarn\s/,
  /^node\s/,
  /^python/,
  /^python3/,
  /^pip\s/,
  /^pip3\s/,
  /^mvn\s/,
  /^gradle/,
  /^make\s/,
  /^cmake\s/,
  /^go\s/,
  /^cargo\s/,
  /^dotnet\s/,
  /^javac\s/,
  /^java\s/,
  /^gcc\s/,
  /^g\+\+\s/,
  /^rustc\s/,
  /^git\s/,
  /^curl\s+-[sSf]/,
  /^wget\s/,
  /^apt-get\s.*-y/,
  /^dnf\s.*-y/,
  /^yum\s.*-y/,
];

/** Dangerous command patterns that always need approval */
const DANGEROUS_COMMAND_PATTERNS = [
  /rm\s+-rf/,
  /rm\s+-r\s/,
  /rmdir/,
  /chmod\s*([0-7]{3})/,
  /chown\s/,
  /sudo\s/,
  /su\s/,
  /systemctl\s/,
  /service\s/,
  /apt-get(?!\s+-y\b)/,
  /dnf(?!\s+-y\b)/,
  /yum(?!\s+-y\b)/,
  /pacman/,
  /brew\s/,
  /docker\s+(rm|rmi|system|volume|container)/,
  /kubectl\s+(delete|drain)/,
  /kill\s/,
  /killall\s/,
  /pkill\s/,
  /passwd\s/,
  /useradd/,
  /userdel/,
  /usermod/,
  /curl.*\|.*sh/,
  /wget.*\|.*sh/,
  />>/,
  /\(>\s/,
  /\|\s*tee/,
  /ssh\s+/,
  /scp\s/,
  /rsync\s/,
  /iptables/,
  /ufw\s/,
  /firewall/,
];

/**
 * 判断命令是否属于「无需用户确认」的安全命令。
 * 仅当命令整体匹配白名单前缀（如 ls/cat/git/npm 等只读或低风险操作）时才返回 true。
 * 注意：白名单只是粗略放行，真正的高危命令仍由 BLOCKED_PATTERNS 与 DANGEROUS_COMMAND_PATTERNS 兜底拦截。
 */
function isSafeCommand(cmd: string): boolean {
  const trimmed = cmd.trim();
  return SAFE_COMMAND_PATTERNS.some((p) => p.test(trimmed));
}

/**
 * 判断命令是否命中「始终需要用户确认」的危险模式（rm -rf、sudo、docker rm、ssh 等）。
 * 命中并不直接拒绝执行，而是交由上层 HITL 门（gateToolExecution）请求用户审批，
 * 与 BLOCKED_PATTERNS 的「直接拒绝」属于两道不同强度的防线。
 */
function isDangerousCommand(cmd: string): boolean {
  return DANGEROUS_COMMAND_PATTERNS.some((p) => p.test(cmd));
}

export const bashTool: Tool = {
  definition: {
    type: "function" as const,
    function: {
      name: "bash",
      description:
        "在项目目录中执行 Shell 命令。支持常见的 Linux 命令（ls、cat、grep、find、git、npm、mvn 等）。" +
        "注意：命令会在后台执行，结果通过 stdout 返回。禁止执行危险操作。",
      parameters: {
        type: "object",
        properties: {
          command: {
            type: "string",
            description: "要执行的 Shell 命令",
          },
          timeout: {
            type: "number",
            description: "超时时间（秒），默认 120 秒",
          },
        },
        required: ["command"],
      },
    },
  },
  riskLevel: "moderate",
  requiresApproval: false,

  handler: async (params: Record<string, unknown>, context: ToolContext): Promise<ToolResult> => {
    // #231：直接调用 handler（单测 / 子代理 / 旧调用方）时同样要挡住空 command，
    // 否则 validateCommand → isDangerousCommand → command.trim() 抛 TypeError。
    // 与 ToolRegistry.execute 的通用守卫互为双保险。
    const rawCommand = params?.command;
    if (typeof rawCommand !== "string" || rawCommand.trim() === "") {
      return {
        success: false,
        output: "",
        error: "bash 工具缺少必填参数 command（要执行的 Shell 命令）。请重新调用并补全。",
      };
    }
    const command = rawCommand;
    const timeoutSec = (params.timeout as number) || 120;
    // §18.6.1 H1：取取消信号，用于 kill 子进程（见下方 spawn 后的监听）
    const signal = context.signal;

    // Always check blocked patterns first
    for (const pattern of BLOCKED_PATTERNS) {
      if (pattern.test(command)) {
        return {
          success: false,
          output: "",
          error: `命令被安全策略拒绝。匹配到危险模式: ${pattern}`,
        };
      }
    }

    // 安全红线接线（#全量审查）：复用 security-manager.validateCommand 的权威危险命令判定，
    // 补齐 BLOCKED_PATTERNS 漏拦的形态——尤其 SSH 隧道无空格变体（ssh -L8080:host）、
    // rm -rf ~/* 、sudo / fdisk / mkfs 等。BLOCKED_PATTERNS 仍保留（覆盖 fork-bomb、
    // wget|sh 等 security-manager 未列的形态），二者互补而非二选一。
    const cmdCheck = validateCommand(command);
    if (!cmdCheck.allowed) {
      return {
        success: false,
        output: "",
        error: cmdCheck.reason || "命令被安全策略拒绝",
      };
    }

    // P3 沙箱裁决：cwd 收监 + 网络出口白名单（静态危险模式已由上方 BLOCKED_PATTERNS 兜底）。
    // 命中沙箱约束直接拒绝，不执行命令。
    const cfg = loadSandboxConfig();
    const verdict = evaluateBashSandbox(command, context.workspacePath, cfg, context.sessionId);
    if (verdict.blocked) {
      return {
        success: false,
        output: "",
        error: verdict.blockReason || "命令被安全策略拒绝（policy 档为宿主策略校验，非 OS 隔离）",
      };
    }

    // #169 路径围栏兜底：正常链路的越界授权已由 agent-loop 的 HITL 门（gateBashPath）在处理，
    // 批准结果写入会话 allowlist 后这里会直接命中放行；此处再判一次，覆盖未过门的调用方
    // （工具直连/子代理/测试），避免「绕过 agent-loop 就没围栏」。
    const guard = guardBashCommand(command, context.workspacePath, context.sessionId);
    if (!guard.ok) {
      return {
        success: false,
        output: "",
        error:
          guard.kind === "protected"
            ? `命令被安全策略拒绝：涉及受保护凭据路径 ${guard.path}（命中 ${guard.pattern}）。`
            : `命令被安全策略拒绝：涉及工作目录外的路径 ${guard.path}，请先在授权卡中批准或设置 MOFORGE_ALLOWED_DIRS。`,
      };
    }

    // 注：危险命令的用户确认已由 agent-loop 的 HITL 工具门（gateToolExecution）在 execute 前统一拦截，
    // 此处不再单独请求批准，避免双份审批逻辑（§4.6/§4.8）。

    // 执行沙盒（功能 C）：按 executionMode 选择隔离后端。
    // 默认 policy = 宿主直接跑 + sandbox.ts 策略约束（无需 Docker/VM，跨平台含 Windows）。
    // docker / os 等隔离后端才进入本模块；不可用则明确报错（不静默退回，避免用户误以为已隔离）。
    const mode = cfg.executionMode ?? "policy";
    if (mode !== "policy") {
      // backendAvailable 是 async：必须 await，否则 !Promise 恒为 false，本守卫永不生效（#168）。
      if (!(await backendAvailable(mode))) {
        const tip =
          mode === "docker"
            ? "请安装 Docker Desktop/WSL2，或设 MOFORGE_SANDBOX_MODE=policy 退回宿主策略沙盒"
            : mode === "os"
              ? "os 沙盒后端当前仅 Linux(bubblewrap) 可用；Windows/macOS 请改用 policy 或 docker"
              : `沙盒后端「${mode}」尚未实现`;
        return {
          success: false,
          output: "",
          error: `沙盒模式(${mode})不可用：${tip}`,
        };
      }
      const res = await runInSandbox(command, context.workspacePath, {
        mode,
        timeoutSec,
        maxOutputBytes: verdict.maxOutputBytes,
        image: cfg.dockerImage,
      });
      return {
        success: res.success,
        output: res.output,
        error: res.error,
        metadata: res.exitCode == null ? undefined : { exitCode: res.exitCode },
      };
    }

    return new Promise((resolve) => {
      let output = "";
      let errorOutput = "";
      let timedOut = false;
      const maxOutputBytes = verdict.maxOutputBytes;

      /*
       * 使用 child_process.spawn 执行命令。
       *
       * spawn vs exec 的区别：
       * - exec：缓冲全部输出后返回（不适合大输出）
       * - spawn：流式处理 stdout/stderr（内存友好，适合大输出）
       *
       * 这里使用 spawn 因为命令可能产生大量输出。
       */
      const child = spawn(command, {
        shell: true, // 通过 shell 执行（支持管道、重定向等）
        cwd: verdict.effectiveCwd, // 在项目目录中执行（已被沙箱收监到工作目录根）
        env: process.env, // 继承当前环境变量
        // #27 修复：移除 spawn 自带的 timeout 选项，避免与下方手动 setTimeout 形成「双超时」竞态。
        // 原实现中 spawn 的 timeout 与手动 setTimeout 都在 timeoutSec*1000 触发：spawn 超时杀进程后可能先触发
        // 'close'（code 为 null、timedOut 尚未置位 → 误判为 success:false 且 output/error 全空丢失），
        // 或触发 'error'（被当作普通启动失败，吞掉「超时」语义与已收集的部分输出）。统一由手动 setTimeout 兜底，
        // 超时信息明确为「命令执行超时 (N 秒)」且保留已收集的部分输出。
      });
      // §18.6.1 H1：监听取消信号，用户中断 / cancel() / agent-loop 超时均会 abort，
      // 立即 kill 子进程并结束 Promise，避免 shell 子进程在后台继续运行（资源泄漏 / 越权执行）。
      const onAbort = () => {
        if (!child.killed) child.kill("SIGKILL");
        if (!timedOut) {
          resolve({
            success: false,
            output: output.trim(),
            error: "命令已被取消（用户中断 / 超时）",
          });
        }
      };
      signal?.addEventListener("abort", onAbort);

      // 收集标准输出
      child.stdout.on("data", (data: Buffer) => {
        output += data.toString();
        // 输出截断：超过 maxOutputBytes 字符时截断
        // 防止超长输出占用太多 token
        if (output.length > maxOutputBytes) {
          output = output.substring(0, maxOutputBytes) + `\n... (输出已截断，共 ${maxOutputBytes} 字符)`;
          child.kill(); // 超长输出时终止进程
        }
      });

      // 收集错误输出
      child.stderr.on("data", (data: Buffer) => {
        errorOutput += data.toString();
      });

      // 进程结束
      child.on("close", (code) => {
        signal?.removeEventListener("abort", onAbort);
        if (timedOut) return;

        const result: string[] = [];
        if (output) result.push(output.trim());
        if (errorOutput) result.push(`[stderr]\n${errorOutput.trim()}`);

        resolve({
          success: code === 0,
          output: result.join("\n\n") || "(命令执行完成，无输出)",
          metadata: { exitCode: code },
        });
      });

      // 处理错误（进程无法启动等）
      child.on("error", (err) => {
        // #27 修复：若已判定超时（手动 setTimeout 已 kill 并 resolve），忽略 kill 触发的 error 事件，避免二次 resolve 覆盖超时结果。
        if (timedOut) return;
        resolve({
          success: false,
          output: "",
          error: `命令执行失败: ${err.message}`,
        });
      });

      // 超时处理
      if (timeoutSec > 0) {
        setTimeout(() => {
          if (!child.killed) {
            timedOut = true;
            child.kill();
            resolve({
              success: false,
              output: output.trim(),
              error: `命令执行超时 (${timeoutSec} 秒)`,
            });
          }
        }, timeoutSec * 1000);
      }
    });
  },
};
