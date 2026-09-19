/**
 * 本地数据目录解析（品牌改名 · 2026-09-17）
 *
 * 新品牌「墨坊 MoForge」的数据目录为 `~/.mofang`。
 * 为保证老用户**不丢数据**：若 `~/.mofang` 不存在、而旧目录 `~/.ai-coding-tool` 存在，
 * 则继续沿用旧目录 —— 历史会话、sessions.db、执行流落库（agent_activity）全部原样保留。
 * 全新安装则直接使用 `~/.mofang`。
 *
 * 注意：本模块只做「回退读取」，**不会**移动/删除任何既有目录。
 */
import * as os from "os";
import * as path from "path";
import * as fs from "fs";

/** 新数据目录名 */
export const DATA_DIR_NAME = ".mofang";

/** 旧数据目录名（兼容回退用，勿删） */
export const LEGACY_DATA_DIR_NAME = ".ai-coding-tool";

/**
 * 解析数据目录：新目录优先；新目录不存在且旧目录存在时回退旧目录。
 */
export function resolveDataDir(): string {
  const home = os.homedir();
  const next = path.join(home, DATA_DIR_NAME);
  const legacy = path.join(home, LEGACY_DATA_DIR_NAME);
  try {
    if (!fs.existsSync(next) && fs.existsSync(legacy)) return legacy;
  } catch {
    /* 忽略权限/不存在等异常，回退到新目录 */
  }
  return next;
}

/** 数据目录（模块级常量，各持久化模块共用，保证全局一致） */
export const DATA_DIR = resolveDataDir();

/** 拼接数据目录下的路径，如 dataPath("sessions.db") */
export function dataPath(...segments: string[]): string {
  return path.join(DATA_DIR, ...segments);
}
