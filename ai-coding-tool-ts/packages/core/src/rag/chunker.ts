/**
 * chunker.ts - 文件分块逻辑
 *
 * 将大文件按语义边界分割成可控大小的 chunk，
 * 保持函数/类的完整性，避免在中间切断。
 */

const DEFAULT_CHUNK_SIZE = 1000;
const DEFAULT_CHUNK_OVERLAP = 100;

const CODE_EXTENSIONS = new Set([
  ".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs",
  ".py", ".java", ".go", ".rs", ".rb",
  ".c", ".cpp", ".h", ".hpp",
  ".vue", ".svelte",
  ".md", ".mdx", ".txt",
  ".json", ".yaml", ".yml", ".toml",
  ".xml", ".html", ".css", ".scss",
  ".sql", ".sh", ".bash", ".zsh",
]);

export interface Chunk {
  content: string;
  startLine: number;
  endLine: number;
}

export interface ChunkOptions {
  chunkSize?: number;
  chunkOverlap?: number;
}

export function isIndexableFile(filePath: string): boolean {
  const ext = filePath.slice(filePath.lastIndexOf(".")).toLowerCase();
  return CODE_EXTENSIONS.has(ext);
}

export function chunkFile(
  content: string,
  options: ChunkOptions = {},
): Chunk[] {
  const chunkSize = options.chunkSize || DEFAULT_CHUNK_SIZE;
  const chunkOverlap = options.chunkOverlap || DEFAULT_CHUNK_OVERLAP;
  const lines = content.split("\n");
  const chunks: Chunk[] = [];

  if (lines.length === 0) return chunks;

  let start = 0;
  while (start < lines.length) {
    let end = Math.min(start + chunkSize, lines.length);

    if (end < lines.length) {
      for (let i = end; i > start + Math.floor(chunkSize / 2); i--) {
        const line = lines[i].trim();
        if (line === "" || line.startsWith("//") || line.startsWith("/*") || line.startsWith("*") || line.startsWith("#") || line === "}") {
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

    start = end - chunkOverlap;
    if (start <= chunks[chunks.length - 1]?.startLine) {
      start = end;
    }
  }

  return chunks;
}

export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}
