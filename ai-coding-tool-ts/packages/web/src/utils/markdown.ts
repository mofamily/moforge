/**
 * 小而美的 Markdown 渲染器（问题2/§4.2）—— 无第三方依赖，覆盖 80% 场景。
 *
 * 设计：
 * - 块级分块（code/heading/list/quote/table/hr/paragraph），避免正则回溯爆炸
 * - 行内渲染（粗体/行内代码/链接/删除线/斜体）
 * - 安全：渲染前一律 escapeHtml，链接 href 仅放行 http(s)/mailto，禁止 javascript:/data:
 *
 * 不上 highlight.js（首版只展示等宽字体 + 边框），后续如需要再引入。
 */

/** 转义 HTML 特殊字符，避免模型输出注入标签 */
export function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** Markdown 块级结构类型 */
export interface MDBlock {
  type: "code" | "heading" | "list" | "quote" | "table" | "paragraph" | "hr" | "details";
  lang?: string;
  level?: number; // heading 1-6
  ordered?: boolean; // list: true=ol false=ul
  items?: string[]; // list items (raw inline text)
  rows?: string[][]; // table rows (first row=header)
  text: string; // 内部纯文本（已转义）或 code body
  raw: string; // 原始 markdown
}

/**
 * 块级分块解析 —— 按行扫描，先切 code fence，再按连续行检测 heading/list/quote/table/hr，剩余归段落。
 * @param src 原始 markdown 文本
 * @returns 块级结构数组
 */
export function parseMarkdown(src: string): MDBlock[] {
  const blocks: MDBlock[] = [];
  const lines = src.split("\n");
  let i = 0;

  while (i < lines.length) {
    const iStart = i; // 安全阀基准：本次循环若 i 未前进，强制 +1 避免死循环
    const line = lines[i];

    // 1. code fence: ```lang ... ```
    const fenceMatch = line.match(/^```(\w*)/);
    if (fenceMatch) {
      const lang = fenceMatch[1] || "";
      const codeLines: string[] = [];
      i++;
      while (i < lines.length && !lines[i].startsWith("```")) {
        codeLines.push(lines[i]);
        i++;
      }
      i++; // skip closing ```
      blocks.push({ type: "code", lang, text: escapeHtml(codeLines.join("\n")), raw: line });
      continue;
    }

    // 2. heading: # ~ ######
    const headingMatch = line.match(/^(#{1,6})\s+(.+)/);
    if (headingMatch) {
      blocks.push({
        type: "heading",
        level: headingMatch[1].length,
        text: escapeHtml(headingMatch[2].trim()),
        raw: line,
      });
      i++;
      continue;
    }

    // 3. hr: --- / *** / ___
    if (/^(-{3,}|\*{3,}|_{3,})\s*$/.test(line)) {
      blocks.push({ type: "hr", text: "", raw: line });
      i++;
      continue;
    }

    // 4. quote: > ...
    if (/^>\s?/.test(line)) {
      const quoteLines: string[] = [];
      while (i < lines.length && /^>\s?/.test(lines[i])) {
        quoteLines.push(lines[i].replace(/^>\s?/, ""));
        i++;
      }
      blocks.push({ type: "quote", text: escapeHtml(quoteLines.join("\n")), raw: quoteLines.join("\n") });
      continue;
    }

    // 5. list: - / * / + / 1.
    // 注意：捕获组用 .* 而非 .+ —— 允许「marker 后无内容」的行（如裸 "- " / "1. "），
    // 否则这类行既不被列表分支消费、又被段落分支当块起始排除，会导致 i 不前进而死循环。
    const ulMatch = line.match(/^[-*+]\s+(.*)/);
    const olMatch = line.match(/^\d+\.\s+(.*)/);
    if (ulMatch || olMatch) {
      const ordered = !!olMatch;
      const items: string[] = [];
      while (i < lines.length) {
        const m = ordered ? lines[i].match(/^\d+\.\s+(.*)/) : lines[i].match(/^[-*+]\s+(.*)/);
        if (m) {
          items.push(m[1]);
          i++;
        } else if (/^\s{2,}\S/.test(lines[i])) {
          // 缩进续行（子项或续行）—— 首版并入上一项
          if (items.length) items[items.length - 1] += " " + lines[i].trim();
          i++;
        } else {
          break;
        }
      }
      blocks.push({ type: "list", ordered, items, text: "", raw: "" });
      continue;
    }

    // 6. table: | ... | ... |
    if (/^\|.+\|/.test(line) && i + 1 < lines.length && /^\|[-:\s|]+\|/.test(lines[i + 1])) {
      const tableLines: string[][] = [];
      // header
      tableLines.push(line.split("|").slice(1, -1).map((c) => c.trim()));
      i += 2; // skip header + separator
      while (i < lines.length && /^\|.+\|/.test(lines[i])) {
        tableLines.push(lines[i].split("|").slice(1, -1).map((c) => c.trim()));
        i++;
      }
      blocks.push({ type: "table", rows: tableLines, text: "", raw: "" });
      continue;
    }

    // 7. <details>...</details>
    if (/<details/i.test(line)) {
      const detailLines: string[] = [];
      while (i < lines.length && !/<\/details>/i.test(lines[i])) {
        detailLines.push(lines[i]);
        i++;
      }
      if (i < lines.length) { detailLines.push(lines[i]); i++; }
      blocks.push({ type: "details", text: escapeHtml(detailLines.join("\n")), raw: detailLines.join("\n") });
      continue;
    }

    // 8. paragraph（连续非空行）
    if (line.trim() === "") {
      i++;
      continue;
    }
    const paraLines: string[] = [];
    while (
      i < lines.length &&
      lines[i].trim() !== "" &&
      !lines[i].match(/^```/) &&
      !lines[i].match(/^(#{1,6})\s/) &&
      !lines[i].match(/^>\s?/) &&
      !lines[i].match(/^[-*+]\s/) &&
      !lines[i].match(/^\d+\.\s/) &&
      !/^\|.+\|/.test(lines[i])
    ) {
      paraLines.push(lines[i]);
      i++;
    }
    blocks.push({ type: "paragraph", text: escapeHtml(paraLines.join("\n")), raw: paraLines.join("\n") });

    // 安全阀：任何情况下都保证 i 前进，杜绝个别内容触发的死循环（防御性兜底）
    if (i === iStart) i++;
  }

  return blocks;
}

/**
 * 行内渲染 —— 粗体/斜体/行内代码/链接/删除线（在已转义的文本上操作）。
 * @param text 已 escapeHtml 的纯文本
 * @returns HTML 片段
 */
export function renderInline(text: string): string {
  let t = text;
  // 行内代码 `code`
  t = t.replace(/`([^`]+)`/g, '<code class="inline-code">$1</code>');
  // 粗体 **text**
  t = t.replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>");
  // 斜体 *text* 或 _text_（避免误匹配粗体后的残留）
  t = t.replace(/(^|[^*])\*([^*]+)\*/g, "$1<em>$2</em>");
  t = t.replace(/_([^_]+)_/g, "<em>$1</em>");
  // 删除线 ~~text~~
  t = t.replace(/~~(.+?)~~/g, "<del>$1</del>");
  // 链接 [text](url) —— href 仅放行 http(s)/mailto，禁止 javascript:/data:
  t = t.replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_, label: string, url: string) => {
    const safeUrl = /^(https?:|mailto:)/i.test(url) ? url : "#";
    return `<a href="${safeUrl}" target="_blank" rel="noopener noreferrer">${label}</a>`;
  });
  // 图片 ![alt](url)
  t = t.replace(/!\[([^\]]*)\]\(([^)]+)\)/g, (_, alt: string, url: string) => {
    const safeUrl = /^(https?:|mailto:)/i.test(url) ? url : "#";
    return `<img src="${safeUrl}" alt="${alt}" class="md-img" />`;
  });
  // 换行
  t = t.replace(/\n/g, "<br>");
  return t;
}

/**
 * 将块级结构拼成 HTML 字符串。
 * @param blocks parseMarkdown 的输出
 * @returns 完整 HTML
 */
export function renderToHtml(blocks: MDBlock[]): string {
  const parts: string[] = [];
  for (const b of blocks) {
    switch (b.type) {
      case "code":
        parts.push(`<pre class="code-block"><code class="language-${b.lang || ""}">${b.text}</code></pre>`);
        break;
      case "heading":
        parts.push(`<h${b.level}>${renderInline(b.text)}</h${b.level}>`);
        break;
      case "list":
        if (b.ordered) {
          parts.push(`<ol>${(b.items || []).map((it) => `<li>${renderInline(escapeHtml(it))}</li>`).join("")}</ol>`);
        } else {
          parts.push(`<ul>${(b.items || []).map((it) => `<li>${renderInline(escapeHtml(it))}</li>`).join("")}</ul>`);
        }
        break;
      case "quote":
        parts.push(`<blockquote>${renderInline(b.text)}</blockquote>`);
        break;
      case "table": {
        const rows = b.rows || [];
        if (rows.length < 1) break;
        const header = rows[0].map((c) => `<th>${renderInline(escapeHtml(c))}</th>`).join("");
        const body = rows
          .slice(1)
          .map((r) => `<tr>${r.map((c) => `<td>${renderInline(escapeHtml(c))}</td>`).join("")}</tr>`)
          .join("");
        parts.push(`<table><thead><tr>${header}</tr></thead><tbody>${body}</tbody></table>`);
        break;
      }
      case "hr":
        parts.push("<hr />");
        break;
      case "details":
        parts.push(`<details>${b.text}</details>`);
        break;
      case "paragraph":
      default:
        parts.push(`<p>${renderInline(b.text)}</p>`);
        break;
    }
  }
  return parts.join("");
}

/** 一站式：markdown 原文 → HTML */
export function renderMarkdown(src: string): string {
  return renderToHtml(parseMarkdown(src || ""));
}
