/**
 * 工作空间受信任目录工具函数（#289 修正版）
 *
 * 受信任目录不再来自 config.json 的全局字段，而是按「工作空间（projectPath）」存 sessions.db。
 * 本文件只保留两个无状态工具：配置数组归一化、路径包含判定。持久化与读取由 SessionManager 负责，
 * 权限判定由 WorkspaceAuthorizer 负责，三者职责分离，避免全局配置串工作空间。
 */
import * as path from "path";

/** 归一化配置中的受信任目录：只收绝对路径，Windows 下去重忽略盘符大小写。 */
export function normalizeTrustedDirs(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of value) {
    if (typeof item !== "string") continue;
    const trimmed = item.trim();
    if (!trimmed || !path.isAbsolute(trimmed)) continue;
    const abs = path.resolve(trimmed);
    const key = process.platform === "win32" ? abs.toLowerCase() : abs;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(abs);
  }
  return out;
}

/** 比较键：Windows 路径大小写不敏感；非根路径统一去掉尾部分隔符，避免 `C:\` 再拼 `\` 变成双反斜杠。 */
function keyOf(p: string): string {
  let abs = path.resolve(p);
  if (process.platform === "win32") abs = abs.toLowerCase();
  if (abs.length > 1 && abs.endsWith(path.sep)) abs = abs.slice(0, -1);
  return abs;
}

/** p 是否等于 dir 或位于 dir 子树下；与 WorkspaceAuthorizer.inside 同口径，额外处理大小写与根目录。 */
export function isPathWithinDir(p: string, dir: string): boolean {
  const kp = keyOf(p);
  const kd = keyOf(dir);
  // 信任盘符根（C:\ → c:）或 POSIX 根（/）即覆盖该根下全部路径。
  if (kd === path.sep || kd.endsWith(":")) return true;
  return kp === kd || kp.startsWith(kd + path.sep);
}
