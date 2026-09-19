<template>
  <div v-if="segments.length" class="flow">
    <!-- 聚合摘要：本轮共执行多少次工具、其中多少次失败（对标 Qoder「执行工具 N 次，其中 M 次失败」） -->
    <div v-if="toolStats.total" class="flow-head">
      <span>执行工具 {{ toolStats.total }} 次</span>
      <span v-if="toolStats.failed" class="fh-fail">，其中 {{ toolStats.failed }} 次失败</span>
    </div>
    <template v-for="(seg, i) in segments" :key="i">
      <!-- 文本段：正文（复用块级 markdown 渲染），流式时显示光标 -->
      <div v-if="seg.kind === 'text'" class="seg seg-text">
        <span class="gutter"><i class="g-dot text" /></span>
        <div class="body">
          <div class="markdown-body" v-html="md(seg.text)" />
          <span v-if="seg.streaming" class="caret" />
        </div>
      </div>

      <!-- 思考段：可折叠「深度思考」 -->
      <div v-else-if="seg.kind === 'thinking'" class="seg seg-think">
        <span class="gutter"><i class="g-dot think" /></span>
        <div class="body">
          <button class="toggle" @click="toggle('think')">
            <el-icon class="caret-ic" :class="{ open: expanded['think'] }"><ArrowRight /></el-icon>
            <span>深度思考</span>
            <span class="think-state">{{ thinkStateText(i) }}</span>
            <span v-if="!expanded['think']" class="think-preview">{{ preview(seg.text) }}</span>
          </button>
          <div v-show="expanded['think']" class="think-body">{{ seg.text }}</div>
        </div>
      </div>

      <!-- 元信息段：检索上下文 / 已规划 / 步骤状态等轻量行 -->
      <div v-else-if="seg.kind === 'meta'" class="seg seg-meta" :class="`m-${seg.tag}`">
        <span class="gutter"><i class="g-dot" :class="metaDot(seg)" /></span>
        <div class="body meta-row">
          <el-icon v-if="seg.tag === 'context'" class="meta-ic"><Search /></el-icon>
          <el-icon v-else-if="seg.tag === 'plan'" class="meta-ic"><MapLocation /></el-icon>
          <el-icon v-else class="meta-ic"><Promotion /></el-icon>
          <span class="meta-label">{{ seg.label }}</span>
          <span v-if="seg.target" class="meta-target">{{ seg.target }}</span>
          <span class="meta-status" :class="`s-${seg.status || 'done'}`">
            <el-icon v-if="seg.status === 'running'" class="is-loading"><Loading /></el-icon>
            <el-icon v-else-if="seg.status === 'error'"><CircleCloseFilled /></el-icon>
            <el-icon v-else-if="seg.status === 'awaiting'"><Clock /></el-icon>
            <el-icon v-else><CircleCheckFilled /></el-icon>
          </span>
        </div>
      </div>

      <!-- 工具段：紧凑行（状态图标 + 人话动作 + 目标 + 状态胶囊），可展开入参/结果 -->
      <div v-else-if="seg.kind === 'tool'" class="seg seg-tool" :class="{ 'is-running': seg.status === 'running' }">
        <span class="gutter"><i class="g-dot" :class="dotClass(seg.status)" /></span>
        <div class="body">
          <button class="tool-row" @click="toggle('tool:' + seg.id)">
            <span class="tool-status" :class="'ts-' + seg.status">
              <el-icon v-if="seg.status === 'running'" class="is-loading"><Loading /></el-icon>
              <el-icon v-else-if="seg.status === 'awaiting'"><Clock /></el-icon>
              <el-icon v-else-if="seg.status === 'rejected'"><CircleClose /></el-icon>
              <el-icon v-else-if="seg.status === 'error'"><CircleCloseFilled /></el-icon>
              <el-icon v-else><CircleCheckFilled /></el-icon>
            </span>
            <span class="tool-label">{{ seg.label }}</span>
            <span class="tool-state" :class="'st-' + seg.status">{{ toolStateLine(seg) }}</span>
            <span class="tool-target" :title="seg.target">{{ seg.target }}</span>
            <el-icon class="caret-ic" :class="{ open: expanded['tool:' + seg.id] }"><ArrowRight /></el-icon>
          </button>
          <div v-show="expanded['tool:' + seg.id]" class="tool-detail">
            <div v-if="seg.input" class="kv">
              <div class="kv-h">入参</div>
              <pre class="kv-pre">{{ seg.input }}</pre>
            </div>
            <div v-if="seg.output" class="kv">
              <div class="kv-h">输出</div>
              <pre class="kv-pre out">{{ seg.output }}</pre>
            </div>
            <div v-if="seg.error" class="kv">
              <div class="kv-h err">错误</div>
              <pre class="kv-pre err">{{ seg.error }}</pre>
            </div>
          </div>
        </div>
      </div>

      <!-- 文件改动段：可展开 Inline Diff -->
      <div v-else-if="seg.kind === 'file'" class="seg seg-file">
        <span class="gutter"><i class="g-dot file" /></span>
        <div class="body">
          <button class="file-row" @click="toggle('file:' + seg.path)">
            <el-icon class="file-ic"><EditPen /></el-icon>
            <span class="file-op" :class="`op-${seg.operation}`">
              {{ seg.operation === "create" ? "新建" : seg.operation === "delete" ? "删除" : "修改" }}
            </span>
            <span class="file-path" :title="seg.path">{{ seg.path }}</span>
            <span class="file-stat">+{{ seg.additions || 0 }} −{{ seg.deletions || 0 }}</span>
            <el-icon class="caret-ic" :class="{ open: expanded['file:' + seg.path] }"><ArrowRight /></el-icon>
          </button>
          <div v-show="expanded['file:' + seg.path]" class="file-diff">
            <div
              v-for="(r, ri) in diffRows(seg.diff || '')"
              :key="ri"
              class="drow"
              :class="r.type"
            >
              <span class="dsign">{{ r.type === 'add' ? '+' : r.type === 'del' ? '-' : ' ' }}</span>
              <span class="dtext">{{ r.text || ' ' }}</span>
            </div>
          </div>
        </div>
      </div>
    </template>

    <!-- 运行尾巴：仍在流式但最后一段不是文本/思考时给个脉冲提示 -->
    <div v-if="streaming && !tailing" class="seg seg-tail">
      <span class="gutter"><i class="g-dot text is-loading" /></span>
      <div class="body tail-text">
        <el-icon class="is-loading"><Loading /></el-icon>
        <span>Agent 正在思考…</span>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, reactive, ref, watch } from "vue";
import {
  ArrowRight, Search, MapLocation, Promotion, EditPen, Loading, Clock, CircleCheckFilled, CircleCloseFilled, CircleClose,
} from "@element-plus/icons-vue";
import { renderMarkdown } from "../utils/markdown";
import type { ExecSeg, SegStatus, SegTool } from "../stores/activity";

const props = defineProps<{
  /** 按发生顺序交错的执行段序列（来自 activity store 按 assistant 消息 id 归类） */
  segments: ExecSeg[];
  /** 本轮是否仍在流式输出（用于显示思考脉冲/光标） */
  streaming?: boolean;
}>();

/** 段展开状态（可折叠的都是工具/文件/思考，按稳定 key 记忆） */
const expanded = reactive<Record<string, boolean>>({});
function toggle(key: string) {
  expanded[key] = !expanded[key];
}

/** 文本段走块级 markdown 渲染 */
function md(src: string): string {
  return renderMarkdown(src || "");
}

/** 思考段折叠态的预览（首行/前若干字） */
function preview(text: string): string {
  const first = (text || "").split("\n").find((l) => l.trim()) || "";
  return first.length > 60 ? first.slice(0, 60) + "…" : first;
}

/** 命令行类工具：状态词用「运行」族（运行中/已运行/运行失败），其余用「执行」族 */
const COMMAND_TOOLS = new Set([
  "bash", "shell", "run_command", "exec", "terminal", "background_terminal",
]);

/** 工具行状态词（对标 Qoder：终端命令 已运行 / 运行失败 / 运行中；写入文件 已完成） */
function toolStateText(seg: SegTool): string {
  const isCmd = COMMAND_TOOLS.has(seg.toolName);
  switch (seg.status) {
    case "running": return isCmd ? "运行中" : "执行中";
    case "done": return isCmd ? "已运行" : "已完成";
    case "error": return isCmd ? "运行失败" : "执行失败";
    case "awaiting": return "待授权";
    case "rejected": return "已拒绝";
    default: return "";
  }
}

/** 运行中工具段的实时耗时（每秒刷新）；仅本轮实时流式时展示，避免历史回放误显巨值 */
const now = ref(Date.now());
const hasRunningTool = computed(
  () => props.segments.some((s) => s.kind === "tool" && s.status === "running"),
);
let tickTimer: ReturnType<typeof setInterval> | null = null;
function startTick() {
  if (tickTimer) return;
  tickTimer = setInterval(() => { now.value = Date.now(); }, 1000);
}
function stopTick() {
  if (tickTimer) { clearInterval(tickTimer); tickTimer = null; }
}
// 仅在有运行中工具时走表，避免大量历史轮次空转定时器
watch(hasRunningTool, (v) => (v ? startTick() : stopTick()), { immediate: true });
onBeforeUnmount(stopTick);
function toolElapsed(seg: SegTool): string {
  if (!props.streaming || seg.status !== "running" || !seg.startedAt) return "";
  const s = Math.floor((now.value - seg.startedAt) / 1000);
  return s >= 1 ? String(s) + "s" : "";
}

/** 「动作 + 状态词」合并展示（如「终端命令 已运行」「运行中 · 12s」） */
function toolStateLine(seg: SegTool): string {
  const base = toolStateText(seg);
  const el = toolElapsed(seg);
  return el ? base + " · " + el : base;
}

/** 思考段状态：本段为流中最后一段且本轮仍在流式 → 思考中，否则已思考 */
function thinkStateText(idx: number): string {
  return props.streaming && idx === props.segments.length - 1 ? "思考中" : "已思考";
}

/** 本轮工具调用聚合统计（顶部摘要行）：执行工具 N 次，其中 M 次失败 */
const toolStats = computed(() => {
  const tools = props.segments.filter((s): s is SegTool => s.kind === "tool");
  return { total: tools.length, failed: tools.filter((s) => s.status === "error").length };
});

/** 末段是否为文本/思考（决定是否显示运行尾巴） */
const tailing = computed(() => {
  const last = props.segments[props.segments.length - 1];
  return last && (last.kind === "text" || last.kind === "thinking");
});

function dotClass(status: SegStatus): string {
  return status === "running" ? "running"
    : status === "error" ? "error"
    : status === "awaiting" ? "awaiting"
    : status === "rejected" ? "rejected"
    : "done";
}

function metaDot(seg: Extract<ExecSeg, { kind: "meta" }>): string {
  if (seg.status === "running") return "running";
  if (seg.status === "error") return "error";
  if (seg.status === "awaiting") return "awaiting";
  return seg.tag === "context" ? "ctx" : seg.tag === "plan" ? "plan" : "step";
}

/** 解析 unified diff 为着色行（供文件段内联展示，只读） */
interface DiffRow { type: "context" | "add" | "del"; text: string }
function diffRows(diff: string): DiffRow[] {
  const out: DiffRow[] = [];
  for (const raw of diff.split("\n")) {
    if (raw.startsWith("--- ") || raw.startsWith("+++ ") || raw.startsWith("@@")) continue;
    if (raw.startsWith("+")) out.push({ type: "add", text: raw.slice(1) });
    else if (raw.startsWith("-")) out.push({ type: "del", text: raw.slice(1) });
    else if (raw.startsWith(" ")) out.push({ type: "context", text: raw.slice(1) });
    else if (raw === "") out.push({ type: "context", text: "" });
  }
  return out;
}
</script>

<style scoped>
.flow {
  display: flex;
  flex-direction: column;
  position: relative;
  padding-left: 4px;
}
.seg {
  display: flex;
  gap: 10px;
  padding: 3px 0;
  position: relative;
}
/* 左侧竖向时间线 */
.seg::before {
  content: "";
  position: absolute;
  left: 6px;
  top: 14px;
  bottom: -3px;
  width: 1px;
  background: var(--border, #e4e7ed);
}
.seg:last-child::before { display: none; }

.gutter {
  flex-shrink: 0;
  width: 13px;
  display: flex;
  justify-content: center;
  padding-top: 5px;
  z-index: 1;
}
.g-dot {
  width: 9px;
  height: 9px;
  border-radius: 50%;
  background: var(--text-muted, #c0c4cc);
  border: 2px solid var(--bg-primary, #fff);
  box-shadow: 0 0 0 1px var(--border, #e4e7ed);
}
.g-dot.text { background: var(--accent, #409eff); }
.g-dot.think { background: #9b59b6; }
.g-dot.ctx { background: #67c23a; }
.g-dot.plan { background: #e6a23c; }
.g-dot.step { background: #409eff; }
.g-dot.file { background: #909399; }
.g-dot.running { background: var(--accent, #409eff); }
.g-dot.done { background: #67c23a; }
.g-dot.error { background: #f56c6c; }
:root .g-dot.awaiting { background: #e6a23c; }
.g-dot.rejected { background: #909399; }
.g-dot.is-loading { animation: flow-pulse 1.1s ease-in-out infinite; }

.body {
  flex: 1;
  min-width: 0;
  /* 消费「设置→字号大小」写入的 CSS 变量；标题/列表/引用用 em 单位会自动跟随缩放 */
  font-size: var(--chat-font-size, 13px);
  color: var(--text-primary);
}

/* 文本段 */
.markdown-body {
  line-height: 1.65;
  word-break: break-word;
}
.markdown-body :deep(p) { margin: 0.3em 0; }
.markdown-body :deep(pre) {
  background: var(--bg-input, #f5f7fa);
  border: 1px solid var(--border, #e4e7ed);
  border-radius: 6px;
  padding: 8px 10px;
  overflow: auto;
}
.markdown-body :deep(code) {
  font-family: var(--font-mono, "Cascadia Code", Consolas, monospace);
  font-size: 12px;
}
/* 与 MessageBubbleV2 对齐：补全标题/列表/引用/表格/分割线等块级 markdown 样式。
   否则「实时执行流」路径（本组件）里表格/标题只走浏览器默认样式，展示不正常（用户反馈）。 */
.markdown-body :deep(h1),
.markdown-body :deep(h2),
.markdown-body :deep(h3),
.markdown-body :deep(h4),
.markdown-body :deep(h5),
.markdown-body :deep(h6) {
  color: var(--text-primary);
  font-weight: 700;
  margin: 0.6em 0 0.3em;
  line-height: 1.4;
}
.markdown-body :deep(h1) { font-size: 1.5em; }
.markdown-body :deep(h2) { font-size: 1.3em; }
.markdown-body :deep(h3) { font-size: 1.15em; }
.markdown-body :deep(h4) { font-size: 1.05em; }
.markdown-body :deep(h5),
.markdown-body :deep(h6) { font-size: 1em; }
.markdown-body :deep(ul),
.markdown-body :deep(ol) {
  margin: 0.3em 0 0.6em;
  padding-left: 1.5em;
}
.markdown-body :deep(li) { margin-bottom: 2px; }
.markdown-body :deep(blockquote) {
  border-left: 3px solid var(--accent, #409eff);
  padding: 4px 12px;
  margin: 6px 0;
  color: var(--text-secondary);
  background: var(--bg-input, #f5f7fa);
  border-radius: 0 6px 6px 0;
}
.markdown-body :deep(table) {
  border-collapse: collapse;
  width: 100%;
  margin: 6px 0;
  font-size: calc(var(--chat-font-size, 13px) * 0.92);
  display: block;
  overflow-x: auto;
}
.markdown-body :deep(th),
.markdown-body :deep(td) {
  border: 1px solid var(--border, #e4e7ed);
  padding: 4px 8px;
  text-align: left;
  white-space: normal;
}
.markdown-body :deep(th) {
  background: var(--bg-input, #f5f7fa);
  font-weight: 600;
  color: var(--text-primary);
}
.markdown-body :deep(hr) {
  border: none;
  border-top: 1px solid var(--border, #e4e7ed);
  margin: 8px 0;
}
.markdown-body :deep(a) { color: var(--accent, #409eff); text-decoration: none; }
.markdown-body :deep(a:hover) { text-decoration: underline; }
.markdown-body :deep(.inline-code) {
  background: var(--bg-input, #f5f7fa);
  padding: 1px 5px;
  border-radius: 4px;
  font-family: var(--font-mono, monospace);
  font-size: 12px;
  color: var(--accent, #409eff);
}
.markdown-body :deep(.md-img) { max-width: 100%; border-radius: 6px; margin: 4px 0; }
.caret {
  display: inline-block;
  width: 7px;
  height: 14px;
  margin-left: 2px;
  background: var(--accent, #409eff);
  vertical-align: text-bottom;
  animation: flow-blink 1s steps(2, start) infinite;
}

/* 思考段 */
.toggle {
  display: flex;
  align-items: center;
  gap: 6px;
  background: none;
  border: none;
  padding: 2px 0;
  cursor: pointer;
  color: #9b59b6;
  font-size: 12.5px;
  font-weight: 600;
}
.think-preview {
  color: var(--text-muted);
  font-weight: 400;
  font-style: italic;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  max-width: 60%;
}
.think-body {
  margin: 4px 0 4px 2px;
  padding: 8px 10px;
  background: rgba(155, 89, 182, 0.07);
  border-left: 2px solid rgba(155, 89, 182, 0.4);
  border-radius: 4px;
  color: var(--text-secondary);
  font-size: 12px;
  white-space: pre-wrap;
  line-height: 1.6;
}

/* 元信息段 */
.meta-row {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  color: var(--text-secondary);
}
.meta-ic { color: var(--text-muted); }
.meta-label { font-weight: 600; color: var(--text-primary); }
.meta-target {
  color: var(--text-secondary);
  font-family: var(--font-mono, monospace);
  font-size: 11.5px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.meta-status { margin-left: auto; display: flex; align-items: center; }
.meta-status .s-running { color: var(--accent, #409eff); }
.meta-status .s-done { color: #67c23a; }
.meta-status .s-error { color: #f56c6c; }
.meta-status .s-awaiting { color: #e6a23c; }

/* 工具段 */
.tool-row {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  background: none;
  border: none;
  padding: 3px 4px;
  border-radius: 6px;
  cursor: pointer;
  text-align: left;
}
.tool-row:hover { background: var(--bg-secondary, #f5f7fa); }
.tool-status { display: flex; align-items: center; flex-shrink: 0; }
.tool-status.ts-running { color: var(--accent, #409eff); }
.tool-status.ts-done { color: #67c23a; }
.tool-status.ts-error { color: #f56c6c; }
:root .tool-status.ts-awaiting { color: #e6a23c; }
.tool-status.ts-rejected { color: #909399; }
.tool-label { font-weight: 600; color: var(--text-primary); flex-shrink: 0; }
.tool-target {
  color: var(--text-secondary);
  font-family: var(--font-mono, monospace);
  font-size: 11.5px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  flex: 1;
  min-width: 0;
}
.tool-detail {
  margin: 2px 0 6px 24px;
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.kv-h {
  font-size: 11px;
  color: var(--text-muted);
  margin-bottom: 2px;
}
.kv-h.err { color: #f56c6c; }
.kv-pre {
  margin: 0;
  background: var(--bg-input, #f5f7fa);
  border: 1px solid var(--border, #e4e7ed);
  border-radius: 6px;
  padding: 7px 9px;
  font-family: var(--font-mono, monospace);
  font-size: 11.5px;
  line-height: 1.5;
  white-space: pre-wrap;
  word-break: break-all;
  max-height: 240px;
  overflow: auto;
  color: var(--text-primary);
}
.kv-pre.out { color: var(--text-secondary); }
.kv-pre.err { color: #f56c6c; background: rgba(245, 108, 108, 0.08); border-color: rgba(245, 108, 108, 0.3); }

/* 文件段 */
.file-row {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  background: none;
  border: none;
  padding: 3px 4px;
  border-radius: 6px;
  cursor: pointer;
  text-align: left;
}
.file-row:hover { background: var(--bg-secondary, #f5f7fa); }
.file-ic { color: #909399; flex-shrink: 0; }
.file-op { font-size: 11px; padding: 0 5px; border-radius: 4px; flex-shrink: 0; }
.op-create { background: rgba(103, 194, 58, 0.18); color: #67c23a; }
.op-modify { background: rgba(64, 158, 255, 0.16); color: var(--accent, #409eff); }
.op-delete { background: rgba(245, 108, 108, 0.16); color: #f56c6c; }
.file-path {
  font-family: var(--font-mono, monospace);
  font-size: 12px;
  color: var(--text-primary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  flex: 1;
  min-width: 0;
}
.file-stat { color: var(--text-muted); font-family: var(--font-mono, monospace); font-size: 11px; flex-shrink: 0; }
.file-diff {
  margin: 2px 0 6px 24px;
  max-height: 300px;
  overflow: auto;
  border: 1px solid var(--border, #e4e7ed);
  border-radius: 6px;
  background: var(--bg-input, #fafafa);
  font-family: var(--font-mono, monospace);
  font-size: 11.5px;
}
.drow { display: flex; gap: 6px; padding: 0 8px; white-space: pre-wrap; word-break: break-all; }
.drow.add { background: rgba(103, 194, 58, 0.12); color: #2e7d32; }
.drow.del { background: rgba(245, 108, 108, 0.12); color: #c0392b; }
.dsign { width: 8px; flex-shrink: 0; color: var(--text-muted); }
.dtext { flex: 1; }

/* 折叠箭头 */
.caret-ic { color: var(--text-muted); transition: transform 0.15s; flex-shrink: 0; }
.caret-ic.open { transform: rotate(90deg); }

/* 运行尾巴 */
.seg-tail .tail-text {
  display: flex;
  align-items: center;
  gap: 6px;
  color: var(--text-muted);
  font-size: 12px;
}
.seg-tail .is-loading { color: var(--accent, #409eff); }

/* 执行工具聚合摘要行 */
.flow-head {
  display: flex;
  align-items: center;
  font-size: 12px;
  color: var(--text-secondary);
  padding: 0 2px 4px;
}
.flow-head .fh-fail { color: #f56c6c; }

/* 工具 / 思考状态词胶囊 */
.tool-state,
.think-state {
  flex-shrink: 0;
  font-size: 11px;
  font-weight: 400;
  padding: 0 6px;
  border-radius: 999px;
  background: rgba(144, 147, 153, 0.14);
  color: var(--text-muted);
}
.think-state { background: rgba(155, 89, 182, 0.14); color: #9b59b6; }
.tool-state.st-running { color: var(--accent, #409eff); background: rgba(64, 158, 255, 0.14); }
.tool-state.st-done { color: #67c23a; background: rgba(103, 194, 58, 0.14); }
.tool-state.st-error { color: #f56c6c; background: rgba(245, 108, 108, 0.14); }
.tool-state.st-awaiting { color: #e6a23c; background: rgba(230, 162, 60, 0.16); }
.tool-state.st-rejected { color: #909399; background: rgba(144, 147, 153, 0.18); }

@keyframes flow-blink { 0%, 100% { opacity: 1; } 50% { opacity: 0; } }
@keyframes flow-pulse { 0%, 100% { opacity: 1; } 50% { opacity: 0.35; } }

/* 运行中工具段：顶部扫光条（agent 处理中每步工具都有可见的扫光质感） */
.seg-tool.is-running {
  position: relative;
  border-radius: 6px;
  background: rgba(var(--accent-rgb), 0.04);
}
.seg-tool.is-running::after {
  content: "";
  position: absolute;
  left: 0;
  right: 0;
  top: 0;
  height: 2px;
  background: linear-gradient(90deg, transparent, var(--accent), transparent);
  background-size: 50% 100%;
  animation: tool-scan 1.4s linear infinite;
  border-radius: 6px 6px 0 0;
}
@keyframes tool-scan {
  0% { background-position: -100% 0; }
  100% { background-position: 200% 0; }
}
@media (prefers-reduced-motion: reduce) {
  .seg-tool.is-running::after { animation: none; }
}
</style>
