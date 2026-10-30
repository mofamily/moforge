/**
 * Security manager。
 *
 * 导出符号：encryptApiKey, decryptApiKey, logOperation, readOperationLog, setSecurityMode, getSecurityMode, addAllowedCommand, addAllowedPath, validateCommand, validatePath。
 */
import { createCipheriv, createDecipheriv, randomBytes, pbkdf2Sync } from "crypto";
import { promises as fs } from "fs";
import path from "path";
import os from "os";
import { dataPath } from "../config/data-dir";

/** 对称加密算法：AES-256-GCM（带认证标签，防篡改） */
import type { OperationLogEntry, SecurityMode } from "./security-manager-types";
export type { OperationLogEntry, SecurityMode } from "./security-manager-types";
const ALGORITHM = "aes-256-gcm";
const KEY_LENGTH = 32;
const IV_LENGTH = 16;
const TAG_LENGTH = 16;
/** 密钥派生盐值（固定），与机器信息共同派生加密密钥 */
const SALT = "ai-coding-tool-v1-key-derivation";
/** PBKDF2 迭代次数，越大密钥越难被暴力破解 */
const ITERATIONS = 100000;
/** 操作日志目录：用户主目录下的 .mofang */
const LOG_DIR = dataPath();
const LOG_FILE = path.join(LOG_DIR, "operations.log");

// ============================================================
// API Key 加密 (AES-256-GCM)
// ============================================================

/** 派生加密密钥。基于机器 hostname + username + 固定 salt */
function deriveKey(): Buffer {
  const machineId = os.hostname() + "|" + (os.userInfo().username || "default");
  return pbkdf2Sync(machineId, SALT, ITERATIONS, KEY_LENGTH, "sha512");
}

/**
 * 加密 API Key（AES-256-GCM）。
 *
 * 使用 `deriveKey` 派生的机器绑定密钥，对明文做随机 IV 加密，
 * 输出 `iv:authTag:encrypted` 三段十六进制拼接，便于安全存储到配置文件。
 *
 * @param plaintext - 待加密的明文 API Key
 * @returns 加密后的字符串（iv:authTag:ciphertext）
 */
export function encryptApiKey(plaintext: string): string {
  const key = deriveKey();
  const iv = randomBytes(IV_LENGTH);
  const cipher = createCipheriv(ALGORITHM, key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, "utf-8"), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return iv.toString("hex") + ":" + authTag.toString("hex") + ":" + encrypted.toString("hex");
}

/**
 * 解密 API Key（AES-256-GCM）。
 *
 * 与 `encryptApiKey` 配对；若输入格式非预期（如旧版明文），
 * 为兼容起见直接原样返回而不抛异常。
 *
 * @param encoded - `encryptApiKey` 产生的 `iv:authTag:ciphertext` 字符串
 * @returns 解密后的明文 API Key
 */
export function decryptApiKey(encoded: string): string {
  try {
    const parts = encoded.split(":");
    if (parts.length !== 3) return encoded;
    const iv = Buffer.from(parts[0], "hex");
    const authTag = Buffer.from(parts[1], "hex");
    const encrypted = Buffer.from(parts[2], "hex");
    const key = deriveKey();
    const decipher = createDecipheriv(ALGORITHM, key, iv);
    decipher.setAuthTag(authTag);
    return Buffer.concat([decipher.update(encrypted), decipher.final()]).toString("utf-8");
  } catch {
    return encoded;
  }
}

// ============================================================
// 操作日志
// ============================================================

/** 单次工具调用的操作日志条目 */

/**
 * 将一次工具调用写入操作日志（追加到日志文件末尾）。
 *
 * 日志写入失败（如磁盘错误）被静默忽略，不影响主流程。
 *
 * @param entry - 待记录的操作日志条目
 */
export async function logOperation(entry: OperationLogEntry): Promise<void> {
  try {
    await fs.mkdir(LOG_DIR, { recursive: true });
    const line = `[${entry.timestamp}] [${entry.tool}] [${entry.success ? "OK" : "FAIL"}] params=${entry.params} output=${entry.outputPreview.substring(0, 200)}\n`;
    await fs.appendFile(LOG_FILE, line, "utf-8");
  } catch {
    /* 日志写入失败不影响主流程 */
  }
}

/**
 * 读取最近的操作日志（默认最近 50 行）。
 *
 * @param lines - 返回的最大行数，默认 50
 * @returns 日志文本；无日志文件时返回提示串
 */
export async function readOperationLog(lines: number = 50): Promise<string> {
  try {
    await fs.access(LOG_FILE);
    const content = await fs.readFile(LOG_FILE, "utf-8");
    const allLines = content.trim().split("\n").filter(Boolean);
    return allLines.slice(-lines).join("\n");
  } catch {
    return "(无操作日志)";
  }
}

// ============================================================
// 白名单 / 黑名单安全策略
// ============================================================

/**
 * 安全策略模式
 * - 'blacklist': 默认模式，禁止列表中的危险操作，其余允许
 * - 'whitelist': 严格模式，仅允许列表中的操作，其余禁止
 */

/**
 * 默认危险命令黑名单
 *
 * 这些命令在任何模式下都应被阻止执行。
 * 参考 guardrail.md 中的系统管理类命令禁止列表。
 */
const DANGEROUS_COMMANDS = [
  // 系统电源与启动
  "shutdown",
  "reboot",
  "poweroff",
  "halt",
  "init",
  "telinit",
  "update-grub",
  "grub-install",
  // 内核与系统参数
  "sysctl",
  "modprobe",
  "insmod",
  "rmmod",
  // 磁盘与文件系统
  "fdisk",
  "parted",
  "gdisk",
  "mkfs",
  "mount",
  "umount",
  "lvcreate",
  "lvremove",
  "pvcreate",
  "vgcreate",
  // 防火墙
  "iptables",
  "ip6tables",
  "nft",
  "ufw",
  "firewall-cmd",
  // 权限与用户管理
  "useradd",
  "userdel",
  "usermod",
  "passwd",
  "visudo",
  "chroot",
  "groupadd",
  "groupdel",
  // 危险删除
  "rm -rf /",
  "rm -rf /*",
  "rm -rf ~",
  // 权限提升
  "sudo",
];

/**
 * 白名单中的安全命令
 *
 * 当 securityMode 为 'whitelist' 时，仅允许以下类别的命令执行。
 */
const ALLOWED_COMMAND_PATTERNS = [
  // 文件操作
  /^ls(\s|$)/,
  /^dir(\s|$)/,
  /^cat(\s|$)/,
  /^head(\s|$)/,
  /^tail(\s|$)/,
  /^wc(\s|$)/,
  /^du(\s|$)/,
  /^df(\s|$)/,
  /^stat(\s|$)/,
  /^file(\s|$)/,
  /^find(\s|$)/,
  /^locate(\s|$)/,
  // 文本处理
  /^echo(\s|$)/,
  /^printf(\s|$)/,
  /^grep(\s|$)/,
  /^rg(\s|$)/,
  /^sed(\s|$)/,
  /^awk(\s|$)/,
  /^sort(\s|$)/,
  /^uniq(\s|$)/,
  /^cut(\s|$)/,
  /^tr(\s|$)/,
  /^tee(\s|$)/,
  // 进程管理
  /^ps(\s|$)/,
  /^top(\s|$)/,
  /^htop(\s|$)/,
  /^pgrep(\s|$)/,
  /^kill(\s|$)/,
  /^pkill(\s|$)/,
  /^killall(\s|$)/,
  // 网络工具
  /^curl(\s|$)/,
  /^wget(\s|$)/,
  /^ping(\s|$)/,
  /^nc(\s|$)/,
  /^netstat(\s|$)/,
  /^ss(\s|$)/,
  /^dig(\s|$)/,
  /^nslookup(\s|$)/,
  // 开发工具
  /^git(\s|$)/,
  /^npm(\s|$)/,
  /^yarn(\s|$)/,
  /^pnpm(\s|$)/,
  /^node(\s|$)/,
  /^python(\d*)(\s|$)/,
  /^python3(\s|$)/,
  /^pip(\d*)(\s|$)/,
  /^pip3(\s|$)/,
  /^go(\s|$)/,
  /^cargo(\s|$)/,
  /^rustc(\s|$)/,
  /^javac?(\s|$)/,
  /^mvn(\s|$)/,
  /^gradle(\s|$)/,
  /^make(\s|$)/,
  /^cmake(\s|$)/,
  /^gcc(\s|$)/,
  /^g\+\+(\s|$)/,
  /^clang(\s|$)/,
  /^docker(\s|$)/,
  /^docker-compose(\s|$)/,
  /^tsc(\s|$)/,
  /^eslint(\s|$)/,
  /^prettier(\s|$)/,
  // 系统信息
  /^uname(\s|$)/,
  /^whoami(\s|$)/,
  /^id(\s|$)/,
  /^date(\s|$)/,
  /^uptime(\s|$)/,
  /^hostname(\s|$)/,
  /^env(\s|$)/,
  /^printenv(\s|$)/,
  // 文件权限（只读操作）
  /^chmod\s+\+x/,
  /^chmod\s+[0-7]{3,4}/,
  /^chown(\s|$)/, // 允许但需记录
  // 编辑器
  /^(vi|vim|nano|emacs)(\s|$)/,
  // 压缩工具
  /^(tar|gzip|gunzip|zip|unzip|bzip2|bunzip2|xz)(\s|$)/,
  // SSH (允许业务部署)
  /^ssh(\s|$)/,
  /^scp(\s|$)/,
  /^rsync(\s|$)/,
];

/** 当前安全模式 */
let currentMode: SecurityMode = "blacklist";

/** 用户自定义的额外命令/路径白名单 */
let extraAllowedCommands: string[] = [];
let extraAllowedPaths: string[] = [];

/**
 * 设置安全模式
 */
export function setSecurityMode(mode: SecurityMode): void {
  currentMode = mode;
}

/**
 * 获取当前安全模式
 */
export function getSecurityMode(): SecurityMode {
  return currentMode;
}

/**
 * 添加额外的允许命令
 */
export function addAllowedCommand(cmd: string): void {
  extraAllowedCommands.push(cmd);
}

/**
 * 添加额外的允许路径
 */
export function addAllowedPath(filePath: string): void {
  extraAllowedPaths.push(path.resolve(filePath)); // 解析为绝对路径，供白名单模式下以 startsWith 做前缀匹配
}

/**
 * Dangerous argument patterns for commands that are otherwise allowed.
 * These are checked against the FULL command string (after command name).
 */
const DANGEROUS_ARG_PATTERNS: { cmdPattern: RegExp; reason: string }[] = [
  { cmdPattern: /\bssh\b.*\s-(?:[^-]*[LRD]|4[LRD])/, reason: "SSH 隧道/端口转发被禁止" },
  { cmdPattern: /\bssh\b.*\s-D\b/, reason: "SSH 动态隧道被禁止" },
];

/**
 * 检查命令是否在危险列表中
 */
function isDangerousCommand(command: string): boolean {
  const trimmed = command.trim();
  const normalized = trimmed.replace(/\s+/g, " ");
  const parts = normalized.split(/\s+/);
  const cmdName = parts[0];

  if (DANGEROUS_ARG_PATTERNS.some((p) => p.cmdPattern.test(normalized))) {
    return true;
  }

  // Special check: rm -rf / variants (rm -fr /, rm --recursive --force /, etc.)
  if (cmdName === "rm") {
    const hasR =
      /(?:\s|^)-(?:[a-z]*r|r[a-z]*)/.test(" " + normalized) || /--recursive\b/.test(normalized);
    const hasF =
      /(?:\s|^)-(?:[a-z]*f|f[a-z]*)/.test(" " + normalized) || /--force\b/.test(normalized);
    const targetRoot = /\s\/(?:\s|\*|$)/.test(normalized) || /\s~(?:\s|\*|$)/.test(normalized);
    if (hasR && hasF && targetRoot) {
      return true;
    }
  }

  // 黑名单匹配：命中内置危险命令即判危险；但若该命令被用户通过 extraAllowedCommands 显式放行，则判为安全
  // （用户白名单优先于内置黑名单——注意这是有意为之的逃生阀，需配合审计日志使用）
  return DANGEROUS_COMMANDS.some((d) => {
    if (d.includes(" ")) {
      return normalized.startsWith(d);
    }
    if (cmdName === d || cmdName.startsWith(d + ".") || normalized.startsWith(d + " ")) {
      return !extraAllowedCommands.some((c) => cmdName === c || cmdName.startsWith(c));
    }
    return false;
  });
}

/**
 * 检查命令是否匹配白名单模式
 */
function matchesAllowedPattern(command: string): boolean {
  const trimmed = command.trim();
  // 检查额外添加的命令
  if (extraAllowedCommands.some((c) => trimmed.startsWith(c))) return true;
  // 检查内置白名单模式
  return ALLOWED_COMMAND_PATTERNS.some((pattern) => pattern.test(trimmed));
}

/**
 * 验证命令是否允许执行
 *
 * 在 blacklist 模式下：阻止危险命令，其余允许
 * 在 whitelist 模式下：仅允许白名单中的命令，其余禁止
 *
 * @returns 'allow' | { deny: string } 其中 deny 包含原因
 */
export function validateCommand(command: string): {
  allowed: boolean;
  reason?: string;
} {
  // 始终阻止危险命令
  if (isDangerousCommand(command)) {
    return {
      allowed: false,
      reason: `命令 "${command.split(/\s+/)[0]}" 被安全策略禁止`,
    };
  }

  // 白名单模式下：额外检查命令是否在允许列表中
  if (currentMode === "whitelist") {
    if (!matchesAllowedPattern(command)) {
      return {
        allowed: false,
        reason: `命令 "${command.split(/\s+/)[0]}" 不在白名单中`,
      };
    }
  }

  return { allowed: true };
}

/**
 * 验证文件路径是否允许操作
 *
 * @param filePath 文件路径
 * @param operation 操作类型 (read/write/delete)
 * @param workspaceRoot 工作空间根目录
 */
export function validatePath(
  filePath: string,
  operation: "read" | "write" | "delete",
  workspaceRoot: string,
): { allowed: boolean; reason?: string } {
  // 校验分层（由严到松，任意一层拒绝即整体拒绝）：
  // ① 操作系统关键路径一律禁止（与平台相关，Windows 另有独立清单）
  // ② 白名单模式下，路径必须落于工作空间或 extraAllowedPaths 内
  // ③ 用户主目录下的敏感目录 / 凭证文件保护（仅 read 拦截密钥类文件）
  const resolved = path.resolve(filePath);
  const workspace = path.resolve(workspaceRoot);

  // 始终禁止操作系统关键路径（按平台区分，确保 Windows 下同样生效）
  const forbiddenPaths =
    process.platform === "win32"
      ? ["C:\\Windows", "C:\\Program Files", "C:\\Program Files (x86)", "C:\\ProgramData"]
      : ["/etc", "/boot", "/sys", "/proc", "/dev", "/root/.ssh"];
  if (forbiddenPaths.some((fp) => resolved === fp || resolved.startsWith(fp + path.sep))) {
    return {
      allowed: false,
      reason: `路径 "${resolved}" 为系统关键目录，禁止访问`,
    };
  }

  // 白名单模式：仅允许工作空间内 + 额外允许的路径
  if (currentMode === "whitelist") {
    // 必须附加 path.sep 或使用严格相等，否则 "/home/user/proj-evil" 会被 "/home/user/proj" 的 startsWith 误判为子路径（越权越界）
    const wsWithSep = workspace + path.sep;
    const inWorkspace = resolved === workspace || resolved.startsWith(wsWithSep);
    const inExtra = extraAllowedPaths.some((ap) => {
      const apResolved = path.resolve(ap);
      return resolved === apResolved || resolved.startsWith(apResolved + path.sep);
    });
    if (!inWorkspace && !inExtra) {
      return { allowed: false, reason: `路径 "${resolved}" 不在白名单中` };
    }
  }

  // 敏感目录读写保护
  if (resolved === os.homedir() || resolved.startsWith(os.homedir() + path.sep)) {
    const protectedDirs = [".ssh", ".gnupg", ".aws", ".azure", ".config/gcloud"];
    const segments = resolved.split(path.sep);
    const matched = protectedDirs.find((pd) => {
      const pdSegments = pd.split("/");
      for (let i = 1; i <= segments.length - pdSegments.length; i++) {
        if (pdSegments.every((ps, psi) => segments[i + psi] === ps)) {
          return true;
        }
      }
      return false;
    });
    if (matched) {
      const opLabel = operation === "read" ? "读取" : operation === "delete" ? "删除" : "写入";
      return {
        allowed: false,
        reason: `路径包含敏感目录 "${matched}"，禁止${opLabel}`,
      };
    }
  }

  // 敏感凭证文件保护
  if (operation === "read") {
    const basename = path.basename(resolved);
    const sensitiveFiles = [
      ".env",
      ".env.local",
      ".env.production",
      ".git-credentials",
      ".secret",
      "credentials.json",
      "service-account.json",
    ];
    if (sensitiveFiles.includes(basename)) {
      return {
        allowed: false,
        reason: `文件 "${basename}" 为敏感凭证文件，禁止读取`,
      };
    }
    const sensitiveExts = [".pem", ".key", ".pfx", ".p12"];
    const ext = path.extname(basename);
    if (sensitiveExts.includes(ext)) {
      return {
        allowed: false,
        reason: `文件扩展名 "${ext}" 为敏感密钥文件，禁止读取`,
      };
    }
    if (/^id_rsa$|^id_ed25519$|^id_ecdsa$|^id_dsa$/.test(basename)) {
      return {
        allowed: false,
        reason: `文件 "${basename}" 为 SSH 私钥，禁止读取`,
      };
    }
  }

  return { allowed: true };
}

