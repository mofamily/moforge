/**
 * Markdown 渲染器（#13 / #172 P2）—— markdown-it 内核。
 *
 * 2026-11-11 由手写正则器换为 markdown-it（项目已有 15.0.2，文件预览 #142 同款内核）。
 * 换引擎原因：手写器仅覆盖 ~80% 场景——嵌套列表被并进父项、代码块无语法高亮；
 * markdown-it 提供完整 CommonMark（嵌套列表/表格等），代码块接 utils/highlight 着色。
 *
 * 安全：html:false（模型产出的原始 HTML 一律转义，防脚本注入）；链接经 markdown-it
 * 默认 validateLink 白名单（拦截 javascript:/data: 等危险协议）；<details>/<summary>
 * 走自建白名单块规则 detailsPlugin，仅这两个标签可成真实折叠块，其余原始 HTML 仍转义。
 *
 * 样式契约：保留手写版的 .code-block / .inline-code / .md-img 类名与元素结构，
 * 三处消费方（MessageBubbleV2 正文 / AgentActivity 过程 / TaskSummaryCard 总结）的
 * scoped 样式 + main-v3.css 的 [data-theme] .markdown-body 暗色覆盖全部继续生效，
 * 不引 github-markdown-css（避免与既有 scoped 样式双重冲突）。
 */
import MarkdownIt from "markdown-it";
import type { MarkdownIt as MarkdownItInstance, StateBlock, Token } from "markdown-it";
import { highlightCode } from "./highlight";

/**
 * 自建 <details>/<summary> 白名单块规则。html:false 下原始 HTML 会被转义成文本，
 * 这里把成对的 details 块识别出来，内部按 markdown 递归渲染，输出真实可折叠块。
 * 按开合计数配对以支持嵌套；无闭合 </details> 时返回 false 交回默认解析（转义成文本），
 * 不会破坏普通段落。
 */
function detailsPlugin(md: MarkdownItInstance): void {
  md.block.ruler.before(
    "paragraph",
    "details_block",
    (state: StateBlock, startLine: number, endLine: number, silent: boolean): boolean => {
      const startPos = state.bMarks[startLine] + state.tShift[startLine];
      const firstLine = state.src.slice(startPos, state.eMarks[startLine]).trim();
      if (!/^<details(\s|>|$)/i.test(firstLine)) return false;
      if (silent) return true;

      let depth = 0;
      let nextLine = startLine;
      let closed = false;
      for (; nextLine < endLine; nextLine++) {
        const pos = state.bMarks[nextLine] + state.tShift[nextLine];
        const text = state.src.slice(pos, state.eMarks[nextLine]);
        const opens = (text.match(/<details(\s|>)/gi) || []).length;
        const closes = (text.match(/<\/details>/gi) || []).length;
        depth += opens - closes;
        if (depth <= 0 && closes > 0) {
          closed = true;
          break;
        }
      }
      if (!closed) return false;

      const blockStart = state.bMarks[startLine] + state.tShift[startLine];
      const blockEnd = state.eMarks[nextLine];
      const full = state.src.slice(blockStart, blockEnd);
      const inner = full.replace(/^<details[^>]*>/i, "").replace(/<\/details>\s*$/i, "");
      let summary = "";
      let body = inner;
      const sumMatch = inner.match(/<summary>([\s\S]*?)<\/summary>/i);
      if (sumMatch) {
        summary = sumMatch[1].trim();
        body = inner.replace(sumMatch[0], "");
      }

      const token = state.push("details_block", "", 0);
      token.content = body.trim();
      token.info = summary;
      token.map = [startLine, nextLine + 1];
      state.line = nextLine + 1;
      return true;
    },
  );

  md.renderer.rules.details_block = (tokens: Token[], idx: number): string => {
    const t = tokens[idx];
    const summary = t.info ? md.renderInline(t.info) : "详情";
    return `<details class="md-details"><summary>${summary}</summary>${md.render(t.content || "")}</details>`;
  };
}

const md = new MarkdownIt({
  html: false,
  linkify: true,
  typographer: true,
  breaks: true,
});

md.use(detailsPlugin);

// 代码围栏：接共享 highlightCode 着色，保留 .code-block / language-X 类名契约。
// token.content 是原始源码（未转义），highlightCode 内部自行转义，避免二次转义。
md.renderer.rules.fence = (tokens: Token[], idx: number): string => {
  const token = tokens[idx];
  const lang = (token.info || "").trim().split(/\s+/)[0].replace(/[^\w-]/g, "");
  return `<pre class="code-block"><code class="language-${lang}">${highlightCode(token.content, lang)}</code></pre>`;
};

// 缩进代码块（4 空格）同样着色并保留 .code-block 契约。
md.renderer.rules.code_block = (tokens: Token[], idx: number): string => {
  return `<pre class="code-block"><code>${highlightCode(tokens[idx].content, "")}</code></pre>`;
};

// 行内代码：保留 .inline-code 类名（消费方 scoped 样式据此着色）。
md.renderer.rules.code_inline = (tokens: Token[], idx: number): string => {
  return `<code class="inline-code">${md.utils.escapeHtml(tokens[idx].content)}</code>`;
};

// 图片：自包含渲染（src 已由 markdown-it validateLink 校验，alt 走 renderInlineAsText），
// 注入 .md-img 类名（消费方据此限宽）。不捕获默认规则，避免依赖其是否存在。
md.renderer.rules.image = (tokens, idx, options, env, renderer): string => {
  const token = tokens[idx];
  const src = String(token.attrGet("src") || "");
  const alt = renderer.renderInlineAsText(token.children || [], options, env);
  const title = token.attrGet("title");
  const titleAttr = title ? ` title="${md.utils.escapeHtml(String(title))}"` : "";
  return `<img class="md-img" src="${md.utils.escapeHtml(src)}" alt="${md.utils.escapeHtml(alt)}"${titleAttr}>`;
};

// 链接：link_open 不在 markdown-it 默认 rules 里（走 renderToken 兜底），不能捕获默认函数。
// 对外链 http(s)/mailto 用 attrSet 注入 target/rel，再走 renderToken（href 已经 validateLink 校验）。
md.renderer.rules.link_open = (tokens, idx, options, env, renderer): string => {
  const href = tokens[idx].attrGet("href");
  if (typeof href === "string" && /^(https?:|mailto:)/i.test(href)) {
    tokens[idx].attrSet("target", "_blank");
    tokens[idx].attrSet("rel", "noopener noreferrer");
  }
  return renderer.renderToken(tokens, idx, options);
};

/** 一站式：markdown 原文 → 安全 HTML（供正文/过程/总结卡 v-html 渲染）。 */
export function renderMarkdown(src: string): string {
  return md.render(src || "");
}