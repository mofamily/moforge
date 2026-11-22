/**
 * <think> 标签流式拆分器（#233）。
 *
 * 背景：部分模型（如 deepseek-v4.1-flash）**不走** reasoning_content 通道返回思考，
 * 而是把 `<think>…</think>` 直接夹在 content 里返回。前端只认 thinking 事件，
 * 于是这些标签连同思考正文一起以**纯文本**渲染进对话气泡 —— 用户看到裸 `<think>`。
 *
 * 为什么必须是有状态的流式拆分：
 * - 标签可能跨 chunk：`<think>` 落在上一个 chunk 末尾、`</think>` 在下一个 chunk 开头；
 * - 甚至只到半个标签（如 `<thi` / `</thi`）就断流 —— 此时**不能**把它当正文或思考吐出去，
 *   否则下一个 chunk 拼上来后标签就再也认不出来了（实测会漏）。
 * 因此这里维护跨 chunk 的缓冲区，逐段吐出「正文」与「思考」两类片段。
 *
 * 判定语义：
 * - `<think>` 与 `</think>` 之间 → 思考；
 * - 其余 → 正文；
 * - 轮次结束时仍未闭合的思考段，按思考处理（模型被截断时的常见形态）。
 * - 标签变体（大小写 / 内嵌空格，如 `< THINK >`）同样识别。
 */
export interface ThinkSplitResult {
  /** 应作为正文输出的片段 */
  text?: string;
  /** 应作为思考内容输出的片段 */
  thinking?: string;
}

/** 开标签：容忍大小写与内嵌空格 */
const OPEN_RE = /<\s*think\s*>/i;
/** 闭标签：容忍大小写与内嵌空格 */
const CLOSE_RE = /<\s*\/\s*think\s*>/i;

export class ThinkTagSplitter {
  /** 跨 chunk 缓冲：可能是半个标签，也可能是一段未闭合的思考 */
  private buf = "";
  /** 当前是否处于思考段内 */
  private inThink = false;

  /**
   * 推入一个流式片段，返回本段可立即下发的正文 / 思考内容。
   * @param chunk 模型返回的 content 增量
   */
  push(chunk: string): ThinkSplitResult {
    if (!chunk) return {};
    this.buf += chunk;

    let text = "";
    let thinking = "";

    for (;;) {
      if (this.inThink) {
        const m = CLOSE_RE.exec(this.buf);
        if (m) {
          if (m.index > 0) thinking += this.buf.slice(0, m.index);
          this.buf = this.buf.slice(m.index + m[0].length);
          this.inThink = false;
          continue;
        }
        // 没有完整闭标签：末尾可能是闭标签的前缀（`</thi`），必须留在缓冲里等下一个 chunk
        const keep = this.partialTailLength(CLOSE_RE, this.buf);
        if (keep > 0) {
          thinking += this.buf.slice(0, this.buf.length - keep);
          this.buf = this.buf.slice(this.buf.length - keep);
        } else {
          thinking += this.buf;
          this.buf = "";
        }
        break;
      }

      const m = OPEN_RE.exec(this.buf);
      if (m) {
        if (m.index > 0) text += this.buf.slice(0, m.index);
        this.buf = this.buf.slice(m.index + m[0].length);
        this.inThink = true;
        continue;
      }
      // 没有完整开标签：末尾可能是开标签的前缀（`<thi`），必须留在缓冲里
      const keep = this.partialTailLength(OPEN_RE, this.buf);
      if (keep > 0) {
        text += this.buf.slice(0, this.buf.length - keep);
        this.buf = this.buf.slice(this.buf.length - keep);
      } else {
        text += this.buf;
        this.buf = "";
      }
      break;
    }

    const out: ThinkSplitResult = {};
    if (text) out.text = text;
    if (thinking) out.thinking = thinking;
    return out;
  }

  /**
   * 轮次结束：把残留缓冲吐出来。
   * - 处于思考段内但没有闭标签（模型被截断）→ 整段按**思考**处理；
   * - 处于正文态但尾部是半个开标签（如 "<thi"）→ 那只是标签碎片、不是正文内容，丢掉，
   *   避免界面上出现 "abc<thi" 这种半截标签。
   */
  flush(): ThinkSplitResult {
    if (!this.buf) return {};
    let rest = this.buf;
    this.buf = "";
    // #235 修正：思考态也要剥离尾部「半个闭标签」（如 </thi），
    // 否则模型被截断在闭标签中途时，思考块里会露出 </thi 碎片。
    if (this.inThink) {
      const keep = this.partialTailLength(CLOSE_RE, rest);
      if (keep > 0) rest = rest.slice(0, rest.length - keep);
      return rest ? { thinking: rest } : {};
    }
    const keep = this.partialTailLength(OPEN_RE, rest);
    if (keep > 0) rest = rest.slice(0, rest.length - keep);
    return rest ? { text: rest } : {};
  }

  /**
   * 判断 buf 末尾是否可能是标签的**前缀**（标签被拆在两个 chunk 之间）。
   * 返回需要保留在缓冲里的尾部字符数（0 = 不需要保留）。
   *
   * #235 修正：旧实现只按「标准形式」`<think>` / `</think>` 逐字符比前缀，
   * 变体标签（`< THINK >` / `< / think >`，大小写 + 内嵌空格）的前缀无法识别，
   * 导致跨 chunk 时整段思考漏进正文。改为「规范化比对」：
   * 取尾部候选（以 `<` 开头、长度不超过标签最大长度），去掉所有空白 + 转小写后，
   * 若是标准标签串的真前缀（且不等于完整标签）则保留。
   */
  private partialTailLength(re: RegExp, buf: string): number {
    if (!buf) return 0;
    const full = re === OPEN_RE ? "<think>" : "</think>";
    // 变体标签可能含多个空格，留 12 字符余量；标准 8 字符 + 余量足够覆盖常见形态
    const maxKeep = Math.min(buf.length, full.length + 12);
    for (let k = maxKeep; k > 0; k--) {
      const tail = buf.slice(buf.length - k);
      if (tail[0] !== "<") continue;
      const norm = tail.replace(/\s+/g, "").toLowerCase();
      if (norm === full) continue; // 已是完整标签，不算「半个」
      if (full.startsWith(norm)) return k;
    }
    return 0;
  }
}
