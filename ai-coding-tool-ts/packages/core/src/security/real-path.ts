/**
 * 真实路径解析（跟随符号链接），安全边界共用工具。
 *
 * 创建于 2026-10-18 12:04:51。自 `tools/file-tools.ts` 原样抽出（#169）：
 * bash 路径围栏需要同一份 symlink 逃逸探测逻辑，重复实现必然漂移。
 */
import * as fs from "fs";
import * as path from "path";

/**
 * 解析真实路径（跟随符号链接），返回最终落点绝对路径。
 *
 * 由于待访问文件可能尚不存在（写/建场景），这里从最深的「已存在祖先目录」起 realpath，
 * 再把剩余相对段拼回，从而探测「symlink -> 越权目录」的逃逸；realpath 失败则回退到词法路径
 * （词法边界已由调用方校验，避免误伤权限受限的正常文件）。
 */
export function realResolveWithin(p: string): string {
  let existing = p;
  // 上溯到最深的已存在祖先
  for (;;) {
    try {
      fs.accessSync(existing);
      break;
    } catch {
      const parent = path.dirname(existing);
      if (parent === existing) {
        existing = p;
        break;
      }
      existing = parent;
    }
  }
  try {
    const realExisting = fs.realpathSync(existing);
    const rel = path.relative(existing, p);
    return rel ? path.resolve(realExisting, rel) : realExisting;
  } catch {
    return p;
  }
}
