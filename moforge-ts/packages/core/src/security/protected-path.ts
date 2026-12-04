/**
 * 受保护路径黑名单（凭据 / 密钥文件）——文件工具与 bash 层共用的唯一来源。
 *
 * 创建于 2026-10-18 12:04:51。自 `tools/file-tools.ts` 抽出（#169）。
 *
 * 修掉的一处静默失效：这套模式原先只写 POSIX 分隔符，而 Windows 下 `path.resolve` 产出
 * `G:\proj\.env` 不含 `/`，15 条模式一条都命中不了 —— 等于凭据围栏在宿主平台整条失效
 * （`read_file .env` 实际是放行的）。现匹配前统一把 `\` 归一成 `/`，Windows 再按小写比一次。
 */

import { brandEnv } from "../config/env";

/** 命中即拒绝访问的凭据/密钥路径模式（对归一为正斜杠后的绝对路径生效） */
const PROTECTED_PATTERNS: RegExp[] = [
  /\/\.git\/config$/,
  /\/\.git-credentials$/,
  /\/\.netrc$/,
  /\/\.npmrc$/,
  /\/\.env$/,
  /\/\.env\./,
  /\/\.ssh\//,
  /\/\.gnupg\//,
  /\/\.aws\/credentials$/,
  /\/\.aws\/config$/,
  /\/\.kube\/config$/,
  /\/\.docker\/config\.json$/,
  /\/credentials\.json$/,
  /\/secrets\//,
  /\/\.secret$/,
  /\/service-account\.json$/,
];

/**
 * 逃生开关：调试 dotenv / 自查凭据文件这类合法需求，由用户显式设
 * `MOFORGE_ALLOW_CREDENTIAL_ACCESS=1`（旧 AI_TOOL_ALLOW_CREDENTIAL_ACCESS 兼容）放开。默认关闭——不给 LLM 自我放行的机会。
 */
export function isCredentialAccessAllowed(): boolean {
  return brandEnv("ALLOW_CREDENTIAL_ACCESS") === "1";
}

/**
 * 非密凭据的模板类文件：按惯例只放键名不含真实密钥（.env.example / .env.sample / .env.template …）。
 * 若不一并豁免，修好分隔符后 `read_file .env.example` 会被 `/\.env\./` 连带拦掉 ——
 * 这类文件恰恰是搭环境时必读的，属于过度拦截。
 */
const NON_SECRET_PATTERNS: RegExp[] = [/\.env\.(example|sample|template|tpl|dist|default|schema|inf|dists)$/i];

/** 把绝对路径归一成可跨平台比对的形式（正斜杠；Windows 大小写不敏感再比一次小写）。 */
function normalizeForMatch(absolutePath: string): string[] {
  const norm = absolutePath.replace(/\\/g, "/");
  return process.platform === "win32" ? [norm, norm.toLowerCase()] : [norm];
}

/**
 * 返回命中的受保护模式源文本；未命中返回 null。
 * @param absolutePath 已解析的绝对路径
 */
export function findProtectedPath(absolutePath: string): string | null {
  if (isCredentialAccessAllowed()) return null;
  for (const cand of normalizeForMatch(absolutePath)) {
    if (NON_SECRET_PATTERNS.some((p) => p.test(cand))) return null;
    const hit = PROTECTED_PATTERNS.find((p) => p.test(cand));
    if (hit) return hit.source;
  }
  return null;
}

/**
 * 检查路径是否命中受保护模式（凭据/密钥文件），命中即抛错阻断访问。
 * @param absolutePath 待检查的绝对路径
 * @throws 命中 PROTECTED_PATTERNS 时抛出 Error（含路径与原因）
 */
export function checkProtectedPath(absolutePath: string): void {
  const hit = findProtectedPath(absolutePath);
  if (hit) {
    throw new Error(
      `受保护路径: "${absolutePath}" — 命中凭据保护规则 ${hit}，禁止访问` +
        `（确需访问请由用户设置环境变量 MOFORGE_ALLOW_CREDENTIAL_ACCESS=1）`,
    );
  }
}
