/**
 * bash 命令路径围栏（#169 · L1/L2）。
 *
 * 创建于 2026-10-18 12:04:51。
 *
 * 补的是「同一道边界被一条命令绕穿」的欠账：文件工具走 `resolveSafePath`
 * （WorkspaceAuthorizer 边界 + symlink 复检 + 凭据黑名单），而 bash 此前一条路径都不看，
 * `cat .env`、`echo x > C:\Windows\...` 全部放行。
 *
 * 定位（口径与 #166 一致，不夸大）：这是**一致性围栏**，能挡住直白形态与无意越界，
 * 但 shell 的表达能力决定它只能 best-effort —— 变量展开、base64、解释器内联代码
 * （`python -c "open(...)"`）、`tar -C`、`find -exec` 都不在抽取范围内。真正的执行边界
 * 需要 OS/容器级隔离（sandbox-runner 的 docker 档），两者互补而非替代。
 */
import * as os from "os";
import * as path from "path";

import type { BashGuardVerdict } from "./bash-guard-types";
import { WorkspaceAuthorizer } from "./workspace-auth";
import { findProtectedPath } from "./protected-path";
import { realResolveWithin } from "./real-path";

/** 分隔符 / 分组字符：在其处切断 token（`>` `>>` `|` `&&` `;` 等自然落单） */
const SEPARATORS = " \t\n\r;|&<>()";

/**
 * 按 shell 语义切 token：单/双引号内不分段。
 *
 * Windows 下反斜杠是路径分隔符而非转义符，故仅在 POSIX 平台把 `\x` 当转义处理，
 * 否则 `G:\proj\.env` 会被吃掉反斜杠而彻底失配。
 */
export function tokenizeShellCommand(command: string): string[] {
  const posixEscape = process.platform !== "win32";
  const toks: string[] = [];
  let cur = "";
  let quote: string | null = null;
  const flush = () => {
    if (cur !== "") {
      toks.push(cur);
      cur = "";
    }
  };
  for (let i = 0; i < command.length; i++) {
    const ch = command[i];
    if (quote) {
      if (ch === quote) {
        quote = null;
      } else {
        cur += ch;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (posixEscape && ch === "\\") {
      const next = command[i + 1];
      if (next !== undefined) {
        cur += next;
        i++;
      }
      continue;
    }
    if (SEPARATORS.includes(ch)) {
      flush();
      continue;
    }
    cur += ch;
  }
  flush();
  return toks;
}

/** 判断 token 是否「像路径」：含分隔符、点开头（dotfile / 相对）、`~` 开头或盘符开头。 */
export function looksLikePathToken(tok: string): boolean {
  if (!tok) return false;
  if (tok.startsWith("-")) return false; // 命令选项
  if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(tok)) return false; // 环境变量赋值 FOO=bar
  if (/^[+-]?[\d.]+$/.test(tok)) return false; // 纯数字 / 版本号
  if (tok.includes("://")) return false; // 网络 URL（file:// 例外，见 resolveCandidate）
  if (/^\/[A-Za-z]$/.test(tok)) return false; // cmd 单字母开关（/d、/y、/s）不是路径
  if (/^\/dev\/null$/i.test(tok) || /^nul$/i.test(tok)) return false; // 丢弃位重定向，不是数据路径
  if (/^[A-Za-z]:[\\/]/.test(tok)) return true; // Windows 绝对路径
  if (tok === "~" || tok.startsWith("~/") || tok.startsWith("~\\")) return true;
  return tok.includes("/") || tok.includes("\\") || tok.startsWith(".");
}

/** 把 token 解析成绝对路径（相对量以工作根为基准）。 */
export function resolveCandidate(tok: string, workspacePath: string): string {
  if (tok === "~" || tok.startsWith("~/") || tok.startsWith("~\\")) {
    return path.resolve(os.homedir(), tok.slice(1).replace(/^[\\/]+/, ""));
  }
  if (/^file:\/\//i.test(tok)) {
    return path.resolve(decodeURIComponent(tok.replace(/^file:\/\/(localhost)?/i, "")));
  }
  // `/etc/passwd` 这类 POSIX 绝对写法在 Windows 上 isAbsolute=false，但语义仍是绝对路径：
  // 交给 path.resolve 挂到当前盘根，结果天然落在工作目录外 → 进入授权判定。
  if (/^[A-Za-z]:[\\/]/.test(tok) || path.isAbsolute(tok) || tok.startsWith("/")) {
    return path.resolve(tok);
  }
  return path.resolve(workspacePath, tok);
}

/**
 * 从命令里抽取待校验的绝对路径（含 symlink 真实落点），按出现顺序去重。
 *
 * @param command 待执行的 shell 命令
 * @param workspacePath 会话工作目录（相对 token 的解析基准）
 */
export function extractPathCandidates(command: string, workspacePath: string): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const ws = path.resolve(workspacePath);
  for (const tok of tokenizeShellCommand(command)) {
    if (!looksLikePathToken(tok)) continue;
    let resolved: string;
    try {
      resolved = resolveCandidate(tok, ws);
    } catch {
      continue; // 非法形态（如超长/畸形 URL）不参与判定，交给后续命令执行自然失败
    }
    if (!resolved || seen.has(resolved)) continue;
    seen.add(resolved);
    out.push(resolved);
    // 与文件工具同口径：符号链接的真实落点一并纳入，防 `ln -s` 指回工作目录外
    const real = realResolveWithin(resolved);
    if (real !== resolved && !seen.has(real)) {
      seen.add(real);
      out.push(real);
    }
  }
  return out;
}

/**
 * 对一条 bash 命令做路径围栏裁决：先扫凭据（硬底线，不可授权），再扫越界（需授权）。
 *
 * @param command 待执行的 shell 命令
 * @param workspacePath 会话工作目录
 * @param sessionId 会话 id（用于命中 env / 已授权目录，以及批准后写回会话 allowlist）
 */
export function guardBashCommand(
  command: string,
  workspacePath: string,
  sessionId: string,
): BashGuardVerdict {
  const candidates = extractPathCandidates(command, workspacePath);

  for (const p of candidates) {
    const pattern = findProtectedPath(p);
    if (pattern) return { ok: false, kind: "protected", path: p, pattern };
  }

  const auth = new WorkspaceAuthorizer(workspacePath, sessionId);
  for (const p of candidates) {
    if (!auth.isAuthorized(p)) return { ok: false, kind: "outside", path: p };
  }

  return { ok: true };
}
