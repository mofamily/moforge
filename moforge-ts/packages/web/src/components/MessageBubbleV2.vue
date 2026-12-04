<template>
  <div class="message-row" :class="msg.role">
    <div v-if="msg.role === 'user'" class="user-bubble">
      <div class="bubble-content" :class="{ collapsed: collapsed && msg.role === 'user' }">{{ msg.content }}</div>
      <div v-if="userMedia.length" class="media-strip">
        <img v-for="(m, i) in userMedia.filter((x) => x.kind === 'image')" :key="'img' + i" :src="m.url" class="media-thumb" alt="附件图片" />
        <video v-for="(m, i) in userMedia.filter((x) => x.kind === 'video')" :key="'vid' + i" :src="m.url" class="media-thumb" controls />
        <audio v-for="(m, i) in userMedia.filter((x) => x.kind === 'audio')" :key="'aud' + i" :src="m.url" class="media-audio" controls />
      </div>
      <span class="bubble-time">{{ formatTime(msg.timestamp) }}</span>
    </div>

    <div v-else-if="msg.role === 'assistant'" class="assistant-block">
      <!-- 问题1/§4.1.3：streaming 且无内容时显示占位，避免用户对着空白等 -->
      <div v-if="msg.streaming && !msg.content" class="streaming-placeholder">
        <span class="ph-cursor">▍</span>
        <span class="ph-text">正在生成…</span>
      </div>
      <div v-else class="markdown-body" v-html="renderedContent" />

      <!-- §H2：真实 LLM 思考流（reasoning_content）折叠展示，默认展开 -->
      <div v-if="thinkingText" class="thinking-block">
        <div class="thinking-head" @click="thinkingOpen = !thinkingOpen">
          <span class="thinking-caret">{{ thinkingOpen ? '▾' : '▸' }}</span>
          <span class="thinking-label">💡 思考过程</span>
          <span class="thinking-meta">{{ thinkingChars }} 字</span>
        </div>
        <pre v-if="thinkingOpen" class="thinking-text">{{ thinkingText }}</pre>
      </div>

      <div v-if="msg.toolCalls?.length" class="tool-calls-section">
        <ToolCallCard
          v-for="tc in msg.toolCalls"
          :key="tc.id"
          :tool-name="tc.function.name"
          :status="getToolStatus(tc.id)"
          :summary="getToolSummary(tc)"
          :tool-args="tc.function.arguments"
          :tool-result="getToolResult(tc.function.name)"
        />
      </div>

      <span class="bubble-time">{{ formatTime(msg.timestamp) }}</span>
    </div>

    <div v-else-if="msg.role === 'tool'" class="tool-message">
      <span class="tool-label">Tool: </span>
      <pre><code>{{ msg.content }}</code></pre>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from "vue";
import ToolCallCard from "./ToolCallCardV2.vue";
import type { ChatMessage } from "../types/chat";
import { renderMarkdown } from "../utils/markdown";
import { splitThinkTags } from "../utils/thinkTags";

/**
 * MessageBubbleV2 —— V2 版单条消息气泡组件。
 * 职责：按 msg.role 分支渲染 user / assistant / tool 三类消息；
 * assistant 消息使用自实现的块级 markdown 渲染器（问题2/§4.2：标题/列表/引用/表格/链接/图片/删除线/代码块），
 * 并挂载其关联的工具调用卡片（ToolCallCardV2）。
 *
 * 关键 props：
 * - msg：单条对话消息（内容、角色、工具调用、工具结果等）
 * - activeToolCalls：当前活动的工具调用列表，用于实时同步工具状态徽标。
 */
const props = defineProps<{
  msg: ChatMessage;
  activeToolCalls?: { id: string; name: string; status: string }[];
  /** 折叠用户提问：仅对 user 角色生效，把气泡内容截断为 3 行（配合「折叠问题」按钮） */
  collapsed?: boolean;
}>();

/**
 * 块级 markdown 渲染（问题2/§4.2）：
 * 替换原 4 个正则，支持标题/列表/引用/表格/链接/图片/删除线/代码块，
 * 渲染前已 escapeHtml + 链接白名单（仅 http(s)/mailto），防 XSS。
 */
/**
 * #231/P13：模型有时会把「规划 JSON / 工具入参」当成正文吐出（截图 #10 那种
 * "index"/"description"/"subSteps" 原文）。直接进 markdown 渲染就是一屏花括号，
 * 既难读又让人误以为程序出错。这里在**展示层**做一次可读化：
 * 仅当整段内容是 JSON 且命中规划/工具入参特征字段时，转成「结构化草案」列表；
 * 普通正文（含正常代码块里的 JSON）完全不受影响。
 */
function prettifyStructuredJson(raw: string): string {
  // #240：定位 JSON 块——不再要求「整段纯 JSON」。真实场景里模型常先写一两句人话
  // （「我先梳理一下当前状态：」）再吐规划 JSON，旧实现 /^[[{]/ 判断直接失败 → 一屏花括号。
  // 支持两种形态：① 整段纯 JSON；② 混排正文里的顶层 JSON 数组/对象块。
  // #241 回归修正：JSON 常被 ```json ... ``` 代码块包裹；若只把 JSON 抠出来、把 ``` 留在
  // prefix/suffix，两个孤立围栏会把中间的结构化列表整个吞进代码块（显示比改前更糟）。
  // 因此这里统一「识别围栏 → 连同围栏一起拿下 → 末尾用规范的 ```json 代码块重建」。
  const FENCE = "```";
  const source = raw || "";
  const trimmed = source.trim();
  const looksJson = (s: string) => s.length >= 20 && /^[[{]/.test(s) && /[\]}]$/.test(s);
  let jsonText = looksJson(trimmed) ? trimmed : "";
  let prefix = "";
  let suffix = "";
  if (!jsonText) {
    // 在正文里找顶层 JSON：从每个 [ / { 起试到各 ] / }，用 JSON.parse 精确配对（不写词法器）。
    const starts = [...source.matchAll(/[[{]/g)].map((m) => m.index!).filter((i) => source.slice(i).length >= 20);
    for (const start of starts) {
      for (let end = source.length; end > start; end--) {
        const ch = source[end - 1];
        if (ch !== "]" && ch !== "}") continue;
        const candidate = source.slice(start, end).trim();
        if (!looksJson(candidate)) continue;
        try {
          JSON.parse(candidate);
          jsonText = candidate;
          prefix = source.slice(0, start);
          suffix = source.slice(end);
          break;
        } catch { /* 继续缩短候选 */ }
      }
      if (jsonText) break;
    }
  }
  if (!jsonText) return raw;

  // 围栏配对清理：仅当 prefix 末尾存在开围栏（``` 或 ```json）且 suffix 开头存在闭围栏时，
  // 才把这一对拆掉；否则原样保留 prefix/suffix 的文本（不碰正文里正常的 ``` 代码块）。
  let p = prefix.trimEnd();
  let s = suffix.trimStart();
  const openFenceAt = p.lastIndexOf(FENCE);
  const closeFenceAt = s.indexOf(FENCE);
  if (openFenceAt >= 0 && closeFenceAt === 0) {
    const tail = p.slice(openFenceAt + FENCE.length).trim();
    // 开围栏后只允许可选语言标记（json），否则视为正文里的普通围栏，不动它
    if (tail === "" || /^[a-zA-Z0-9]*$/.test(tail)) {
      p = p.slice(0, openFenceAt).trimEnd();
      s = s.slice(FENCE.length).trimStart();
    }
  }
  prefix = p;
  suffix = s;
  let parsed: unknown;
  try { parsed = JSON.parse(jsonText); } catch { return raw; }
  const rows: any[] = Array.isArray(parsed) ? parsed : (parsed && typeof parsed === "object" ? [parsed] : []);
  if (!rows.length) return raw;
  // 结构化特征扩展 #240：兼容模型自造的别名字段（safetyLevel/dependsOn/subtasks），
  // 这些字段在 core planner 里不被识别，但在展示层应能读成人话，避免一屏花括号。
  const isStructured = rows.every((r) => r && typeof r === "object"
    && ("description" in r || "subSteps" in r || "subtasks" in r || "expectedOutcome" in r || "toolName" in r));
  if (!isStructured) return raw;
  const lines: string[] = [];
  if (prefix) lines.push(prefix, "");
  lines.push("**结构化草案**（模型输出了 JSON，已转为人话列表；原始 JSON 见下方代码块）", "");
  for (const r of rows) {
    const idx = r.index != null ? `第 ${r.index} 项` : "条目";
    lines.push(`- **${idx}**：${String(r.description || r.name || r.title || "（无描述）").replace(/\s+/g, " ")}`);
    // #232 审核修正：补上 toolName —— 「模型吐了工具入参」这个原始场景里，
    // 用户恰恰需要看到是哪个工具、带了什么参数。
    if (r.toolName) lines.push(`  - 工具：${String(r.toolName)}`);
    if (r.expectedOutcome) lines.push(`  - 预期：${String(r.expectedOutcome).replace(/\s+/g, " ").slice(0, 200)}`);
    if (r.safety || r.safetyLevel) lines.push(`  - 安全等级：${String(r.safety || r.safetyLevel)}`);
    const subs = Array.isArray(r.subSteps) ? r.subSteps : (Array.isArray(r.subtasks) ? r.subtasks : undefined);
    if (subs) lines.push(`  - 子步骤 ${subs.length} 个`);
  }
  if (suffix) lines.push("", suffix);
  // #232 审核修正：旧实现用摘要**替换**原文，却宣称「原文未丢失」——实际 toolName / params /
  // index 等字段全部消失。这里把原文一并保留（用代码块，markdown 渲染器 html:false 也安全）。
  lines.push("");
  lines.push("**原始 JSON**：");
  lines.push("");
  lines.push("```json");
  lines.push(jsonText);
  lines.push("```");
  return lines.join("\n");
}

/**
 * #233：正文里可能夹带 `<think>…</think>`（部分模型不走 reasoning_content 通道，
 * 直接把思考塞进 content）。core 已在流式层拆分（新消息不会再有），
 * 但历史消息已落库 —— 这里在展示层再剥一次，让老会话立刻恢复正常渲染。
 */
const thinkSplit = computed(() => splitThinkTags(props.msg.content || ""));

const renderedContent = computed(() =>
  renderMarkdown(prettifyStructuredJson(thinkSplit.value.body)),
);

/**
 * §H2：聚合本消息累积的推理流文本，提供折叠展示。
 * #233：并入从正文里剥离出的 `<think>` 段 —— 历史消息没有 reasoning_content 流，
 * 思考内容只存在于正文的标签里，不并入的话「思考过程」区块不会出现。
 */
const thinkingOpen = ref(true);
const thinkingText = computed(() => {
  const fromStream = props.msg.thinking && props.msg.thinking.length ? props.msg.thinking.join("") : "";
  const fromTag = thinkSplit.value.thinks.join("\n\n");
  return [fromStream, fromTag].filter(Boolean).join("\n\n");
});
const thinkingChars = computed(() => thinkingText.value.length);

/** 归一化用户消息的多模态附件，供气泡内渲染缩略图：优先用已落盘的 attachments.url，回退到当轮内存态 images.dataUrl。 */
const userMedia = computed<{ kind: string; url: string }[]>(() => {
  const atts = props.msg.attachments;
  if (atts && atts.length) {
    return atts.map((a) => ({ kind: a.kind, url: a.url }));
  }
  const imgs = props.msg.images;
  if (imgs && imgs.length) {
    return imgs.map((im) => ({ kind: "image", url: im.dataUrl }));
  }
  return [];
});

/** 把时间戳格式化为「刚刚 / N 分钟前 / N 小时前 / 月日 时分」的相对时间。 */
function formatTime(ts: number) {
  const d = new Date(ts);
  const now = new Date();
  const diff = now.getTime() - d.getTime();
  if (diff < 60000) return "刚刚";
  if (diff < 3600000) return `${Math.floor(diff / 60000)} 分钟前`;
  if (diff < 86400000) return `${Math.floor(diff / 3600000)} 小时前`;
  return `${d.getMonth() + 1}/${d.getDate()} ${d.getHours().toString().padStart(2, "0")}:${d.getMinutes().toString().padStart(2, "0")}`;
}

/** 根据活动工具调用列表，推导某工具调用卡片应展示的状态（pending/running/done/error）。 */
function getToolStatus(toolCallId: string): "pending" | "running" | "done" | "error" {
  if (!props.activeToolCalls) return "done";
  const atc = props.activeToolCalls.find((t) => t.id === toolCallId);
  if (!atc) return "done";
  if (atc.status === "running") return "running";
  if (atc.status === "error" || atc.status === "failed") return "error";
  return "done";
}

/** 从工具调用参数里提取路径/URL 作为摘要；无结构化参数时截断原文。 */
function getToolSummary(tc: { function: { name: string; arguments: string } }) {
  try {
    const args = JSON.parse(tc.function.arguments);
    const path = args.filePath || args.path || args.url || "";
    if (path) return `${tc.function.name}: ${path}`;
  } catch {}
  const raw = tc.function.arguments;
  return raw.length > 40 ? raw.slice(0, 40) + "..." : raw;
}

/** 从 msg.toolResults 里取对应工具名的结果，返回结构化 { success, output, error }（供 ToolCallCardV2 着色/折叠/复制）。 */
function getToolResult(toolName: string) {
  if (!props.msg.toolResults) return undefined;
  const tr = props.msg.toolResults.find((r) => r.name === toolName);
  if (!tr) return undefined;
  return { success: tr.result.success, output: tr.result.output, error: tr.result.error };
}
</script>

<style scoped>
.message-row {
  padding: var(--space-sm) var(--space-xl);
  animation: fadeIn 0.2s ease;
}

.message-row.user {
  display: flex;
  justify-content: flex-end;
}

.user-bubble {
  display: inline-flex;
  flex-direction: column;
  align-items: flex-end;
  max-width: 70%;
}

/* 多模态附件缩略图条（图片/视频/音频），与用户气泡右对齐 */
.user-bubble .media-strip {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 8px;
  align-items: flex-end;
}
.user-bubble .media-thumb {
  max-width: 160px;
  max-height: 160px;
  border-radius: 10px;
  border: 1px solid var(--border-color, rgba(255, 255, 255, 0.12));
  background: #000;
  object-fit: cover;
}
.user-bubble .media-audio {
  width: 220px;
  margin-top: 4px;
}

.user-bubble .bubble-content {
  background: var(--bg-input);
  color: var(--text-primary);
  border-radius: 16px 16px 4px 16px;
  padding: 10px 16px;
  font-size: var(--chat-font-size, 14px);
  line-height: 1.5;
  white-space: pre-wrap;
  word-break: break-word;
}
/* 折叠用户提问：仅保留前 3 行，避免超长输入刷屏（配合「折叠问题」按钮展开） */
.user-bubble .bubble-content.collapsed {
  display: -webkit-box;
  -webkit-line-clamp: 3;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

.assistant-block {
  max-width: 85%;
  font-size: var(--chat-font-size, 14px);
}

/* 问题1/§4.1.3：streaming 占位（虚线框 + 跳动光标），避免空白等待 */
.streaming-placeholder {
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 8px 12px;
  border: 1px dashed var(--border);
  border-radius: var(--radius);
  color: var(--text-muted);
  font-size: 13px;
  min-height: 24px;
}

.streaming-placeholder .ph-cursor {
  animation: ph-blink 1s step-end infinite;
}

.streaming-placeholder .ph-text {
  font-weight: 500;
}

@keyframes ph-blink {
  0%, 50% { opacity: 1; }
  51%, 100% { opacity: 0; }
}

.assistant-block :deep(p) {
  margin-bottom: 4px;
  font-size: var(--chat-font-size, 14px);
  line-height: 1.7;
  color: var(--text-primary);
}

.assistant-block :deep(.code-block) {
  background: var(--bg-input);
  border: 1px solid var(--border);
  border-radius: var(--radius);
  padding: var(--space-md);
  margin: var(--space-sm) 0;
  overflow-x: auto;
  font-family: var(--font-mono);
  font-size: 13px;
  line-height: 1.5;
}

.assistant-block :deep(.code-block code) {
  color: var(--text-secondary);
}

.assistant-block :deep(.inline-code) {
  background: var(--bg-input);
  padding: 1px 6px;
  border-radius: 4px;
  font-family: var(--font-mono);
  font-size: 13px;
  color: var(--accent);
}

.assistant-block :deep(strong) {
  color: var(--text-primary);
}

/* 问题2/§4.2：markdown 块级元素样式 */
.assistant-block :deep(h1),
.assistant-block :deep(h2),
.assistant-block :deep(h3),
.assistant-block :deep(h4),
.assistant-block :deep(h5),
.assistant-block :deep(h6) {
  color: var(--text-primary);
  font-weight: 700;
  margin: var(--space-sm) 0 4px;
  line-height: 1.4;
}
.assistant-block :deep(h1) { font-size: 1.5em; }
.assistant-block :deep(h2) { font-size: 1.3em; }
.assistant-block :deep(h3) { font-size: 1.15em; }
.assistant-block :deep(h4) { font-size: 1.05em; }
.assistant-block :deep(h5),
.assistant-block :deep(h6) { font-size: 1em; }

.assistant-block :deep(ul),
.assistant-block :deep(ol) {
  margin: 4px 0 8px;
  padding-left: 1.5em;
  font-size: var(--chat-font-size, 14px);
  line-height: 1.7;
  color: var(--text-primary);
}
.assistant-block :deep(li) {
  margin-bottom: 2px;
}

.assistant-block :deep(blockquote) {
  border-left: 3px solid var(--accent);
  padding: 4px 12px;
  margin: 6px 0;
  color: var(--text-secondary);
  background: var(--bg-input);
  border-radius: 0 var(--radius) var(--radius) 0;
  font-size: var(--chat-font-size, 14px);
}

.assistant-block :deep(table) {
  border-collapse: collapse;
  width: 100%;
  margin: 6px 0;
  font-size: 13px;
}
.assistant-block :deep(th),
.assistant-block :deep(td) {
  border: 1px solid var(--border);
  padding: 4px 8px;
  text-align: left;
}
.assistant-block :deep(th) {
  background: var(--bg-input);
  font-weight: 600;
  color: var(--text-primary);
}

.assistant-block :deep(hr) {
  border: none;
  border-top: 1px solid var(--border);
  margin: 8px 0;
}

.assistant-block :deep(a) {
  color: var(--accent);
  text-decoration: none;
}
.assistant-block :deep(a:hover) {
  text-decoration: underline;
}

.assistant-block :deep(.md-img) {
  max-width: 100%;
  border-radius: var(--radius);
  margin: 4px 0;
}

.assistant-block :deep(del) {
  color: var(--text-muted);
}

.assistant-block :deep(em) {
  color: var(--text-secondary);
}

/* §H2：推理流折叠块 */
.thinking-block {
  margin: var(--space-sm) 0;
  border: 1px solid var(--border);
  border-radius: var(--radius);
  background: var(--bg-input);
  overflow: hidden;
}
.thinking-head {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 6px 10px;
  cursor: pointer;
  user-select: none;
  font-size: 13px;
  color: var(--text-secondary);
}
.thinking-head:hover {
  background: rgba(0, 0, 0, 0.03);
}
.thinking-caret {
  font-size: 11px;
  color: var(--text-muted);
}
.thinking-label {
  font-weight: 600;
  color: var(--text-primary);
}
.thinking-meta {
  margin-left: auto;
  font-size: 11px;
  color: var(--text-muted);
}
.thinking-text {
  margin: 0;
  padding: 8px 12px;
  max-height: 240px;
  overflow: auto;
  white-space: pre-wrap;
  word-break: break-word;
  font-family: var(--font-mono);
  font-size: 12.5px;
  line-height: 1.6;
  color: var(--text-secondary);
  border-top: 1px solid var(--border);
}

.tool-calls-section {
  margin: var(--space-sm) 0;
}

.bubble-time {
  font-size: 11px;
  color: var(--text-muted);
  margin-top: 4px;
  display: block;
}

.tool-message {
  padding: var(--space-sm) var(--space-md);
  font-size: 12px;
  color: var(--text-muted);
}

.tool-message pre {
  margin: 4px 0 0;
  white-space: pre-wrap;
  word-break: break-all;
}

.tool-label {
  font-weight: 600;
  color: var(--text-muted);
}

@keyframes fadeIn {
  from { opacity: 0; transform: translateY(4px); }
  to { opacity: 1; transform: translateY(0); }
}
</style>
