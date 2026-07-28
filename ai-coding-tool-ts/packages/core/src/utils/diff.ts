/**
 * 零依赖文本 diff 工具（Myers 差分算法实现）
 *
 * 用于 Inline Diff 逐条 accept/reject（§6.10）与文件改动预览（§6.3）。
 * 不依赖任何第三方库——手写 Myers 算法生成 unified diff 结构。
 */

export interface DiffHunk {
  /** 旧文件起始行（1-based） */
  oldStart: number;
  /** 新文件起始行（1-based） */
  newStart: number;
  /** 该 hunk 内的变更行 */
  lines: DiffLine[];
}

export interface DiffLine {
  /** 行类型：'context' 上下文 / 'add' 新增 / 'del' 删除 */
  type: "context" | "add" | "del";
  /** 行内容（不含前缀符号） */
  text: string;
  /** 旧文件行号（del/context 有值） */
  oldNo?: number;
  /** 新文件行号（add/context 有值） */
  newNo?: number;
}

export interface DiffResult {
  hunks: DiffHunk[];
  additions: number;
  deletions: number;
  /** 是否无差异 */
  empty: boolean;
}

/**
 * 按行做 LCS（最长公共子序列）回溯，产出编辑脚本。
 * 标准 O(ND) Myers 算法（简化版，足以处理文件级 diff）。
 */
function myersEditScript(oldLines: string[], newLines: string[]): Array<"equal" | "del" | "add"> {
  const n = oldLines.length;
  const m = newLines.length;
  // dp[i][j] = LCS 长度
  const dp: number[][] = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      if (oldLines[i] === newLines[j]) dp[i][j] = dp[i + 1][j + 1] + 1;
      else dp[i][j] = Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }
  const script: Array<"equal" | "del" | "add"> = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (oldLines[i] === newLines[j]) {
      script.push("equal");
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      script.push("del");
      i++;
    } else {
      script.push("add");
      j++;
    }
  }
  while (i < n) {
    script.push("del");
    i++;
  }
  while (j < m) {
    script.push("add");
    j++;
  }
  return script;
}

/**
 * 生成 unified diff 结构（用于前端逐行 accept/reject）。
 * @param oldText 旧内容
 * @param newText 新内容
 * @param contextLines 每个 hunk 上下文行数（默认 3）
 */
export function unifiedDiff(oldText: string, newText: string, contextLines = 3): DiffResult {
  const oldLines = oldText.split("\n");
  const newLines = newText.split("\n");
  const script = myersEditScript(oldLines, newLines);

  // 先展开成带标记的序列
  const seq: DiffLine[] = [];
  let oi = 0;
  let ni = 0;
  for (const op of script) {
    if (op === "equal") {
      seq.push({ type: "context", text: oldLines[oi], oldNo: oi + 1, newNo: ni + 1 });
      oi++;
      ni++;
    } else if (op === "del") {
      seq.push({ type: "del", text: oldLines[oi], oldNo: oi + 1 });
      oi++;
    } else {
      seq.push({ type: "add", text: newLines[ni], newNo: ni + 1 });
      ni++;
    }
  }

  // 合并相邻 change 行（del/add）为 hunks，context 行用 contextLines 间隔
  const hunks: DiffHunk[] = [];
  let additions = 0;
  let deletions = 0;
  let i = 0;
  while (i < seq.length) {
    // 跳过纯 context
    if (seq[i].type === "context") {
      i++;
      continue;
    }
    // 找到当前 hunk 的 del 起点
    const hunkStart = i;
    let j = i;
    let lastChange = i;
    while (j < seq.length) {
      if (seq[j].type !== "context") lastChange = j;
      // 允许最多 contextLines 个 context 间隔后结束 hunk
      if (seq[j].type === "context") {
        let ctxCount = 0;
        let k = j;
        while (k < seq.length && seq[k].type === "context" && ctxCount < contextLines) {
          ctxCount++;
          k++;
        }
        if (k < seq.length && seq[k].type !== "context") {
          j = k;
          continue;
        } else break;
      }
      j++;
    }
    const hunkEnd = lastChange + 1;
    const slice = seq.slice(hunkStart, hunkEnd);
    // 头部 context
    const headCtx: DiffLine[] = [];
    let p = hunkStart - 1;
    let c = 0;
    while (p >= 0 && seq[p].type === "context" && c < contextLines) {
      headCtx.unshift(seq[p]);
      p--;
      c++;
    }
    // 尾部 context
    const tailCtx: DiffLine[] = [];
    let q = hunkEnd;
    let c2 = 0;
    while (q < seq.length && seq[q].type === "context" && c2 < contextLines) {
      tailCtx.push(seq[q]);
      q++;
      c2++;
    }
    const lines = [...headCtx, ...slice, ...tailCtx];
    const oldStart = lines.find((l) => l.oldNo != null)?.oldNo ?? hunkStart + 1;
    const newStart = lines.find((l) => l.newNo != null)?.newNo ?? hunkStart + 1;
    for (const l of slice) {
      if (l.type === "add") additions++;
      else if (l.type === "del") deletions++;
    }
    hunks.push({ oldStart, newStart, lines });
    // 推进游标：跳过本 hunk 已消费的尾部 context，避免下一轮扫描将其误判为新的变更起点
    i = hunkEnd + tailCtx.length;
  }

  return { hunks, additions, deletions, empty: hunks.length === 0 };
}

/**
 * 把 diff 结构序列化为标准 unified diff 文本（带 @@ 头）。
 */
export function diffToUnifiedText(result: DiffResult, oldLabel = "a", newLabel = "b"): string {
  const out: string[] = [`--- ${oldLabel}`, `+++ ${newLabel}`];
  for (const h of result.hunks) {
    const oldCount = h.lines.filter((l) => l.type !== "add").length;
    const newCount = h.lines.filter((l) => l.type !== "del").length;
    out.push(`@@ -${h.oldStart},${oldCount} +${h.newStart},${newCount} @@`);
    for (const l of h.lines) {
      const prefix = l.type === "add" ? "+" : l.type === "del" ? "-" : " ";
      out.push(prefix + l.text);
    }
  }
  return out.join("\n");
}

/**
 * 根据前端逐行 accept/reject 的选择，重建新文件内容。
 * @param accepts 与 diff 行一一对应的布尔数组（true=采用该变更，false=丢弃）
 *   - add 行被接受 → 保留新内容
 *   - del 行被接受 → 删除旧内容（即不出现在结果）
 *   - context 行始终保留
 */
export function applyAcceptedLines(
  oldText: string,
  newText: string,
  accepted: boolean[],
  contextLines = 3,
): string {
  const result = unifiedDiff(oldText, newText, contextLines);
  // 展平所有行（含 context）按顺序对应 accepted
  const flat: DiffLine[] = [];
  for (const h of result.hunks) flat.push(...h.lines);
  const out: string[] = [];
  flat.forEach((l, idx) => {
    const keep = accepted[idx] ?? l.type === "context";
    if (l.type === "context") {
      out.push(l.text);
    } else if (l.type === "add") {
      if (keep) out.push(l.text);
    } else if (l.type === "del") {
      if (!keep) out.push(l.text); // 接受删除 → 保留旧内容（即不删除）
    }
  });
  return out.join("\n");
}
