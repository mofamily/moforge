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
const renderedContent = computed(() => renderMarkdown(props.msg.content || ""));

/** §H2：聚合本消息累积的推理流文本，提供折叠展示 */
const thinkingOpen = ref(true);
const thinkingText = computed(() =>
  props.msg.thinking && props.msg.thinking.length ? props.msg.thinking.join("") : ""
);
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
