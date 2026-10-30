/**
 * chunker.ts - 文件分块逻辑
 *
 * 将大文件按语义边界分割成可控大小的 chunk，
 * 保持函数/类的完整性，避免在中间切断。
 */
import type { Chunk, ChunkOptions } from "./chunker-types";
export type { Chunk, ChunkOptions } from "./chunker-types";

/** 默认每块的最大行数（1000 行） */
const DEFAULT_CHUNK_SIZE = 1000;
/** 相邻块之间的重叠行数，避免在语义边界处被切断 */
const DEFAULT_CHUNK_OVERLAP = 100;

/** 可纳入索引的文件扩展名集合 */
const CODE_EXTENSIONS = new Set([
  ".ts",
  ".tsx",
  ".js",
  ".jsx",
  ".mjs",
  ".cjs",
  ".py",
  ".java",
  ".go",
  ".rs",
  ".rb",
  ".c",
  ".cpp",
  ".h",
  ".hpp",
  ".vue",
  ".svelte",
  ".md",
  ".mdx",
  ".txt",
  ".json",
  ".yaml",
  ".yml",
  ".toml",
  ".xml",
  ".html",
  ".css",
  ".scss",
  ".sql",
  ".sh",
  ".bash",
  ".zsh",
]);



/**
 * 判断文件是否可纳入索引（按扩展名）。
 *
 * @param filePath 文件路径
 * @returns 扩展名在可索引集合内时为 true
 */
export function isIndexableFile(filePath: string): boolean {
  const ext = filePath.slice(filePath.lastIndexOf(".")).toLowerCase();
  return CODE_EXTENSIONS.has(ext);
}

/**
 * 将文件内容按行分块，尽量在空行/注释/花括号等自然边界切断以保持语义完整。
 *
 * @param content 文件源码
 * @param options.chunkSize 每块最大行数，默认 1000
 * @param options.chunkOverlap 块间重叠行数，默认 100
 * @returns 分块结果列表（含起止行）
 */
export function chunkFile(content: string, options: ChunkOptions = {}): Chunk[] {
  const chunkSize = options.chunkSize || DEFAULT_CHUNK_SIZE;
  const chunkOverlap = options.chunkOverlap || DEFAULT_CHUNK_OVERLAP;
  const lines = content.split("\n");
  const chunks: Chunk[] = [];

  if (lines.length === 0) return chunks;

  let start = 0;
  while (start < lines.length) {
    let end = Math.min(start + chunkSize, lines.length);

    // 从尾部向前回溯，找到空行/注释/} 等自然边界，避免从函数/类中间切断
    if (end < lines.length) {
      for (let i = end; i > start + Math.floor(chunkSize / 2); i--) {
        const line = lines[i].trim();
        if (
          line === "" ||
          line.startsWith("//") ||
          line.startsWith("/*") ||
          line.startsWith("*") ||
          line.startsWith("#") ||
          line === "}"
        ) {
          end = i;
          break;
        }
      }
    }

    chunks.push({
      content: lines.slice(start, end).join("\n"),
      startLine: start + 1,
      endLine: end,
    });

    // 下一块从 end - overlap 处开始。注意 start 为 0-based 索引，而 chunk.startLine 为 1-based 行号，
    // 此处比较仅为保守的进度判定：当 overlap 过大或回溯未找到边界导致新起点没有越过上一块起点时，
    // 强制推进到 end，避免 start 原地不动造成的死循环。
    start = end - chunkOverlap;
    if (start <= chunks[chunks.length - 1]?.startLine) {
      start = end;
    }
  }

  return chunks;
}

/**
 * 粗略估算文本 token 数（按 1 token ≈ 4 字符）。
 *
 * @param text 待估算文本
 * @returns 估算的 token 数
 */
export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

