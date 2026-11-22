/**
 * 正文里的 `<think>…</think>` 段剥离（#233）。
 *
 * 为什么前端也要做一层：
 * - core 已在**流式层**拆分（新消息不会再有裸标签），但**历史消息**已落库，
 *   其中包含此前模型夹带进 content 的 `<think>…</think>`；
 * - 展示层做一次剥离，可让历史会话立刻恢复正常渲染，不必等待用户重开会话。
 *
 * 与 core 的流式拆分器（packages/core/src/utils/think-tag-splitter.ts）语义一致，
 * 但这里是**一次性**处理整段文本，不涉及跨 chunk 的状态。
 */

/** 开标签：sticky，标签必从当前扫描位开始 */
const OPEN_RE = /<\s*think\s*>/iy;
/** 闭标签：global，思考内容夹在中间，需从开标签后向后搜索 */
const CLOSE_RE = /<\s*\/\s*think\s*>/ig;

export interface ThinkSplit {
  /** 剥离后的正文 */
  body: string;
  /** 抽出的思考段（已去空白、去空段） */
  thinks: string[];
}

/**
 * 把正文中的 `<think>…</think>` 段抽出来。
 * - 未闭合的思考段（模型被截断）按「到文末」处理；
 * - 没有标签时原样返回，不做任何裁剪。
 */
export function splitThinkTags(raw: string): ThinkSplit {
  const text = raw || "";
  if (!text) return { body: text, thinks: [] };

  const thinks: string[] = [];
  let body = "";
  let i = 0;
  const n = text.length;

  // #236 修正：逐字符扫描，跳过围栏代码块 ```...``` 与行内代码 `...`。
  // 讲解 <think> 特性时正文里会出现字面标签，旧实现无上下文判定会把整段吞进思考块。
  while (i < n) {
    // 围栏代码块：整段原样并入正文，不解析其中标签
    if (text.startsWith("```", i)) {
      const end = text.indexOf("```", i + 3);
      const stop = end === -1 ? n : end + 3;
      body += text.slice(i, stop);
      i = stop;
      continue;
    }
    // 行内代码：反引号包裹的内容原样并入正文
    if (text[i] === "`") {
      const end = text.indexOf("`", i + 1);
      const stop = end === -1 ? i + 1 : end + 1;
      body += text.slice(i, stop);
      i = stop;
      continue;
    }
    // 开标签只在 `<` 处尝试（sticky）
    if (text[i] === "<") {
      OPEN_RE.lastIndex = i;
      const om = OPEN_RE.exec(text);
      if (om) {
        const contentStart = i + om[0].length;
        CLOSE_RE.lastIndex = contentStart;
        const cm = CLOSE_RE.exec(text);
        if (!cm) {
          thinks.push(text.slice(contentStart)); // 未闭合：到文末
          i = n;
          break;
        }
        thinks.push(text.slice(contentStart, cm.index));
        i = cm.index + cm[0].length;
        continue;
      }
    }
    body += text[i];
    i++;
  }

  return {
    body: body.trim(),
    thinks: thinks.map((t) => t.trim()).filter(Boolean),
  };
}
