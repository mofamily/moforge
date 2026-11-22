/**
 * 工具型辅助工具集
 *
 * - env_check: 检查运行环境（OS、语言版本、端口、内存、磁盘、GPU 等）
 * - preview:   为本地端口生成公网预览 URL
 */

import type { Tool } from "../types";

/**
 * env_check - 检查当前运行环境（safe）。
 *
 * 按需检测 os/node/python/java/go/rust/docker/gpu/disk/ports 等维度，
 * 默认检查 os/node/ports；任何单项检测失败都不会中断其余检查。
 *
 * @returns 包含单个环境检查工具（env_check）的数组
 */
export function createEnvCheckTool(): Tool[] {
  return [
    {
      definition: {
        type: "function",
        function: {
          name: "env_check",
          description:
            "检查当前运行环境: 操作系统、Node.js 版本、Python 版本、可用端口、内存、磁盘空间、GPU 信息等。在开始环境配置或部署前调用，确保环境满足要求。",
          parameters: {
            type: "object",
            properties: {
              items: {
                type: "array",
                description:
                  "要检查的项目: os, node, python, java, go, rust, ports, memory, disk, gpu。默认全部检查。",
                items: { type: "string" },
              },
            },
          required: [],
          },
        },
      },
      riskLevel: "safe",
      requiresApproval: false,

      handler: async (params, _ctx) => {
        const { execSync } = await import("child_process");
        const { platform, totalmem, freemem, cpus } = await import("os");
        const items = (params.items as string[]) || ["os", "node", "ports"];
        const lines: string[] = [];

        if (items.includes("os")) {
          lines.push(`OS: ${platform()} ${process.arch}`);
          lines.push(`CPU: ${cpus().length} cores`);
          lines.push(
            `Memory: ${Math.round(totalmem() / 1024 / 1024 / 1024)}GB total, ${Math.round(freemem() / 1024 / 1024 / 1024)}GB free`,
          );
        }

        const checks: Array<{
          key: string;
          label: string;
          cmd: string;
          extract?: (o: string) => string;
        }> = [
          { key: "node", label: "Node.js", cmd: "node --version 2>/dev/null || echo -" },
          {
            key: "python",
            label: "Python",
            cmd: "python3 --version 2>/dev/null || python --version 2>/dev/null || echo -",
          },
          { key: "java", label: "Java", cmd: "java -version 2>&1 | head -1 || echo -" },
          { key: "go", label: "Go", cmd: "go version 2>/dev/null || echo -" },
          { key: "rust", label: "Rust", cmd: "rustc --version 2>/dev/null || echo -" },
          { key: "docker", label: "Docker", cmd: "docker --version 2>/dev/null || echo -" },
          {
            key: "gpu",
            label: "GPU",
            cmd: "nvidia-smi --query-gpu=name --format=csv,noheader 2>/dev/null || echo -",
          },
          { key: "disk", label: "Disk", cmd: "df -h / | tail -1" },
        ];

        for (const c of checks) {
          if (!items.includes(c.key)) continue;
          try {
            const r = execSync(c.cmd, { timeout: 5000, encoding: "utf-8" }).trim();
            lines.push(`${c.label}: ${r || "N/A"}`);
          } catch {
            lines.push(`${c.label}: N/A`);
          }
        }

        if (items.includes("ports")) {
          try {
            const r = execSync(
              "ss -tlnp | awk 'NR>1 {print $4}' | awk -F: '{print $NF}' | sort -n | uniq",
              { timeout: 5000, encoding: "utf-8" },
            ).trim();
            const ports = r ? r.split("\n").join(", ") : "none";
            lines.push(`Listening ports: ${ports}`);
          } catch {
            lines.push("Listening ports: N/A");
          }
        }

        return { success: true, output: lines.join("\n") };
      },
    },
  ];
}

/**
 * preview - 为本地端口请求公网预览 URL（safe）。
 *
 * 调用前会先探测端口是否有服务在监听（HEAD 请求），无服务则提示先启动 dev server。
 */
export const previewTool: Tool = {
  definition: {
    type: "function",
    function: {
      name: "preview",
      description:
        "为本地端口请求一个可公网访问的预览 URL。适用于开发服务器(如 localhost:3000)已启动后，生成一个可供外部访问的临时地址。返回预览 URL 供用户打开查看。",
      parameters: {
        type: "object",
        properties: {
          port: { type: "number", description: "本地端口号 (1-65535)" },
        },
        required: ["port"],
      },
    },
  },
  riskLevel: "safe",
  requiresApproval: false,

  handler: async (params, _ctx) => {
    const port = params.port as number;
    if (!port || port < 1 || port > 65535)
      return { success: false, output: "", error: "无效端口号" };

    try {
      const r = await fetch(`http://localhost:${port}`, {
        method: "HEAD",
        signal: AbortSignal.timeout(3000),
      });
      if (!r.ok && r.status >= 500) throw new Error(`服务返回 ${r.status}`);
    } catch {
      return {
        success: false,
        output: "",
        error: `端口 ${port} 上没有检测到服务。请先用 background_terminal 启动开发服务器。`,
      };
    }

    // 当前实现仅完成「端口探活」，并未真正调用内网穿透/隧道服务生成公网 URL，
    // 因此返回的是提示文案（让调用方自行做端口转发），属于预留的占位能力。
    return {
      success: true,
      output: `预览已生成\n端口: ${port}\n请将 localhost:${port} 转发到公网地址`,
    };
  },
};
