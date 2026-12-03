<template>
  <div v-if="segments.length" class="flow">
    <!-- #185：过程区（可折叠）。工具/思考/文件/元信息/过程旁白都在这里，收起时只收这一区，
         正文（下方 answer）永不随之隐藏 —— 修复「有工具就产卡、卡把正文顶替掉」。 -->
    <div v-if="!processCollapsed" class="flow-process">
    <!-- 聚合摘要：本轮共执行多少次工具、其中多少次失败（全局折叠开关，保留 #71 P1） -->
    <button v-if="toolStats.total" class="flow-head" :class="{ collapsed: toolsCollapsed }" @click="toolsCollapsed = !toolsCollapsed">
      <el-icon class="fh-caret" :class="{ open: !toolsCollapsed }"><ArrowRight /></el-icon>
      <span>执行工具 {{ toolStats.total }} 次</span>
      <span v-if="toolStats.failed" class="fh-fail">，其中 {{ toolStats.failed }} 次失败</span>
    </button>

    <template v-for="block in processBlocks" :key="block.kind === 'seg' ? 's' + block.key : block.gid">
      <!-- ============ 工具折叠组（#76 P1：按文本段为界切分，组内可整体折叠） ============ -->
      <template v-if="block.kind === 'group'">
        <div v-if="!toolsCollapsed" class="tool-group">
          <button class="tg-head" :class="{ collapsed: groupCollapsed[block.gid] }" @click="toggleGroup(block.gid)">
            <el-icon class="tg-caret" :class="{ open: !groupCollapsed[block.gid] }"><ArrowRight /></el-icon>
            <span class="tg-title">工具调用 {{ block.indices.length }} 次</span>
            <span v-if="groupFailed(block.indices)" class="tg-fail">，其中 {{ groupFailed(block.indices) }} 次失败</span>
          </button>
          <div v-if="!groupCollapsed[block.gid]" class="tg-body">
            <!-- 组内工具段（沿用 #71 单行样式 + 序号徽标） -->
            <div
              v-for="k in block.indices"
              :key="'tool' + toolAt(k).id"
              v-show="!toolsCollapsed"
              class="seg seg-tool"
              :class="{ 'is-running': toolAt(k).status === 'running' }"
            >
              <span class="gutter"><i class="g-dot" :class="dotClass(toolAt(k).status)" /></span>
              <div class="body">
                <button class="tool-row" @click="toggle('tool:' + toolAt(k).id)">
                  <span class="tool-idx">{{ toolSeq(k) }}</span>
                  <span class="tool-status" :class="'ts-' + toolAt(k).status">
                    <el-icon v-if="toolAt(k).status === 'running'" class="is-loading"><Loading /></el-icon>
                    <el-icon v-else-if="toolAt(k).status === 'awaiting'"><Clock /></el-icon>
                    <el-icon v-else-if="toolAt(k).status === 'rejected'"><CircleClose /></el-icon>
                    <el-icon v-else-if="toolAt(k).status === 'error'"><CircleCloseFilled /></el-icon>
                    <el-icon v-else><CircleCheckFilled /></el-icon>
                  </span>
                  <span class="tool-label">{{ toolAt(k).label }}</span>
                  <span class="tool-state" :class="'st-' + toolAt(k).status">{{ toolStateLine(toolAt(k)) }}</span>
                  <span class="tool-target" :title="toolAt(k).target">{{ toolAt(k).target }}</span>
                  <el-icon class="caret-ic" :class="{ open: expanded['tool:' + toolAt(k).id] }"><ArrowRight /></el-icon>
                </button>
                <div v-if="toolSummary(toolAt(k))" class="tool-sub">{{ toolSummary(toolAt(k)) }}</div>
                <div v-if="expanded['tool:' + toolAt(k).id]" class="tool-detail">
                  <div v-if="toolAt(k).input" class="kv">
                    <div class="kv-h">
                      入参
                      <button class="kv-copy" @click.stop="copyText(toolAt(k).input || '', '入参')">复制</button>
                    </div>
                    <pre class="kv-pre" v-html="hlLine(toolAt(k).input || '', toolAt(k).target)"></pre>
                  </div>
                  <div v-if="toolAt(k).output" class="kv">
                    <div class="kv-h">
                      输出
                      <button class="kv-copy" @click.stop="copyText(toolAt(k).output || '', '输出')">复制</button>
                    </div>
                    <pre class="kv-pre out scroll-body" v-html="hlLine(outView(toolAt(k)), toolAt(k).target)"></pre>
                    <button v-if="outTruncated(toolAt(k))" class="kv-expand" @click.stop="toggleOut(toolAt(k).id)">
                      {{ outExpanded[toolAt(k).id] ? '▲ 收起' : `▼ 展开全部（共 ${outLines(toolAt(k)).length} 行）` }}
                    </button>
                  </div>
                  <div v-if="toolAt(k).error" class="kv">
                    <div class="kv-h err">错误</div>
                    <pre class="kv-pre err">{{ toolAt(k).error }}</pre>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </template>

      <!-- ============ 非工具段（文本/思考/元信息/文件/提问） ============ -->
      <template v-else>
        <!-- 文本段 -->
        <div v-if="segAt(block.idx).kind === 'text'" class="seg seg-text">
          <span class="gutter"><i class="g-dot text" /></span>
          <div class="body">
            <div class="markdown-body" v-html="renderedTextHtml[block.idx] || ''" />
            <span v-if="segTextStreaming(block.idx)" class="caret" />
          </div>
        </div>

        <!-- 思考段（收起态仅保留标题行，展开才显示正文；按段独立折叠） -->
        <div v-else-if="segAt(block.idx).kind === 'thinking'" class="seg seg-think">
          <span class="gutter"><i class="g-dot think" /></span>
          <div class="body">
            <button class="toggle" @click="toggle('think:' + block.key)">
              <el-icon class="caret-ic" :class="{ open: expanded['think:' + block.key] }"><ArrowRight /></el-icon>
              <span>深度思考</span>
              <span class="think-state">{{ thinkStateText(block.idx) }}</span>
            </button>
            <div v-show="expanded['think:' + block.key]" class="think-body think-expanded-body scroll-body">{{ segThinkText(block.idx) }}</div>
          </div>
        </div>

        <!-- 元信息段 -->
        <div v-else-if="segAt(block.idx).kind === 'meta'" class="seg seg-meta" :class="`m-${segMeta(block.idx).tag}`">
          <span class="gutter"><i class="g-dot" :class="metaDot(segMeta(block.idx))" /></span>
          <div class="body meta-row">
            <el-icon v-if="segMeta(block.idx).tag === 'context'" class="meta-ic"><Search /></el-icon>
            <el-icon v-else-if="segMeta(block.idx).tag === 'plan'" class="meta-ic"><MapLocation /></el-icon>
            <el-icon v-else class="meta-ic"><Promotion /></el-icon>
            <span class="meta-label">{{ segMeta(block.idx).label }}</span>
            <span v-if="segMeta(block.idx).target" class="meta-target">{{ segMeta(block.idx).target }}</span>
            <span class="meta-status" :class="`s-${segMeta(block.idx).status || 'done'}`">
              <el-icon v-if="segMeta(block.idx).status === 'running'" class="is-loading"><Loading /></el-icon>
              <el-icon v-else-if="segMeta(block.idx).status === 'error'"><CircleCloseFilled /></el-icon>
              <el-icon v-else-if="segMeta(block.idx).status === 'awaiting'"><Clock /></el-icon>
              <el-icon v-else><CircleCheckFilled /></el-icon>
            </span>
          </div>
        </div>

        <!-- 文件改动段（#76 P0：片段标头 + 行高亮 + 仅显示变更） -->
        <div v-else-if="segAt(block.idx).kind === 'file'" class="seg seg-file">
          <span class="gutter"><i class="g-dot file" /></span>
          <div class="body">
            <button class="file-row" @click="toggle('file:' + segFile(block.idx).path)">
              <el-icon class="file-ic"><EditPen /></el-icon>
              <span class="file-op" :class="`op-${segFile(block.idx).operation}`">
                {{ segFile(block.idx).operation === "create" ? "新建" : segFile(block.idx).operation === "delete" ? "删除" : "修改" }}
              </span>
              <span class="file-path" :title="segFile(block.idx).path">{{ segFile(block.idx).path }}</span>
              <span class="file-stat">+{{ segFile(block.idx).additions || 0 }} −{{ segFile(block.idx).deletions || 0 }}</span>
              <el-icon class="caret-ic" :class="{ open: expanded['file:' + segFile(block.idx).path] }"><ArrowRight /></el-icon>
            </button>
            <div v-show="expanded['file:' + segFile(block.idx).path]" class="file-diff">
              <div class="fd-toolbar">
                <span class="fd-name" :title="segFile(block.idx).path">{{ shortPath(segFile(block.idx).path) }}</span>
                <span class="fd-stat">+{{ segFile(block.idx).additions || 0 }} −{{ segFile(block.idx).deletions || 0 }}</span>
                <button class="fd-copy" @click.stop="copyText(segFile(block.idx).diff || '', 'diff')">复制</button>
                <button class="fd-toggle" :class="{ on: showOnlyChanges }" @click="showOnlyChanges = !showOnlyChanges">仅显示变更</button>
              </div>
              <div
                v-for="(r, ri) in fileRows(segFile(block.idx))"
                :key="ri"
                class="drow"
                :class="r.type"
              >
                <span class="dno old">{{ r.oldNo ?? '' }}</span>
                <span class="dno new">{{ r.newNo ?? '' }}</span>
                <span class="dsign">{{ r.type === 'add' ? '+' : r.type === 'del' ? '-' : ' ' }}</span>
                <span class="dtext" v-html="hlLine(r.text || ' ', segFile(block.idx).path)"></span>
              </div>
            </div>
          </div>
        </div>

        <!-- 提问段 -->
        <div v-else-if="segAt(block.idx).kind === 'ask'" class="seg seg-ask" :class="`ask-${segAsk(block.idx).status}`">
          <span class="gutter"><i class="g-dot ask" /></span>
          <div class="body">
            <button class="ask-row" @click="toggle('ask:' + segAsk(block.idx).id)">
              <el-icon class="ask-ic"><ChatDotRound /></el-icon>
              <span class="ask-title">向用户提问（{{ segAsk(block.idx).questions.length }} 项）</span>
              <span v-if="segAsk(block.idx).status === 'asked'" class="ask-state awaiting">等待回答…</span>
              <span v-else class="ask-state">已回答</span>
              <el-icon class="caret-ic" :class="{ open: expanded['ask:' + segAsk(block.idx).id] }"><ArrowRight /></el-icon>
            </button>
            <div v-show="expanded['ask:' + segAsk(block.idx).id]" class="ask-detail">
              <div v-for="(q, qi) in segAsk(block.idx).questions" :key="q.qid" class="ask-item">
                <div class="ask-q">
                  <span class="qidx">{{ qi + 1 }}.</span>{{ q.question }}
                  <span v-if="q.supplement" class="badge-sup">补充</span>
                </div>
                <div class="ask-a">{{ answerTextOf(segAsk(block.idx), q) }}</div>
              </div>
            </div>
          </div>
        </div>
      </template>
    </template>

    <!-- 运行尾巴 -->
    <div v-if="streaming && !tailing" class="seg seg-tail">
      <span class="gutter"><i class="g-dot text is-loading" /></span>
      <div class="body tail-text">
        <el-icon class="is-loading"><Loading /></el-icon>
        <span>Agent 正在思考…</span>
      </div>
    </div>
    </div>

    <!-- #222：结论区（本轮正文）默认展开，展开/收起完全由用户手动控制，绝不自动收起。
         与「Agent 执行过程」分工不同：过程区在有总结后由父组件 ChatPanelV3 自动收起、用户可展开查看；
         结论区是完整交付物，总结卡只是浓缩结论，收起只会让用户多点一次。
         流式输出期间不提供收起按钮（避免收起后新内容不可见），仍由 answerHtml 的 rAF 节流渲染。 -->
    <div v-if="answerText" class="seg seg-answer">
      <span class="gutter"><i class="g-dot text" /></span>
      <div class="body">
        <button v-if="!answerExpanded" class="answer-fold" @click="answerExpanded = true">
          <el-icon class="caret-ic"><ArrowRight /></el-icon>
          <span>本轮正文已收起 · 点击展开原文</span>
        </button>
        <template v-else>
          <div class="markdown-body answer-body" v-html="answerHtml" />
          <button v-if="!streaming" class="answer-fold-back" @click="answerExpanded = false">收起正文</button>
          <span v-if="answerStreaming" class="caret" />
        </template>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, reactive, ref, watch } from "vue";
import {
  ArrowRight, Search, MapLocation, Promotion, EditPen, Loading, Clock, CircleCheckFilled, CircleCloseFilled, CircleClose, ChatDotRound,
} from "@element-plus/icons-vue";
import { ElMessage } from "element-plus";
import { renderMarkdown } from "../utils/markdown";
import { highlightCode, langByPath } from "../utils/highlight";
import type { ExecSeg, SegStatus, SegTool, SegAsk, AskQView, SegText, SegThinking, SegFile } from "../stores/activity";

const props = defineProps<{
  /** 按发生顺序交错的执行段序列（来自 activity store 按 assistant 消息 id 归类） */
  segments: ExecSeg[];
  /** 本轮是否仍在流式输出（用于显示思考脉冲/光标） */
  streaming?: boolean;
  /** #185：过程区是否收起。只影响过程区；结论区（answer 通道）默认展开且仅手动收起（#222） */
  processCollapsed?: boolean;
}>();

// #222：结论区展开态。初值 true = 默认展开；只由用户点击切换，
// 不再依赖「有总结卡 + 过程区收起 + 非流式」的轮末条件（#221 曾整套删除，按用户澄清恢复为手动控制）。
const answerExpanded = ref(true);

/** 段展开状态（可折叠的都是工具/文件/思考，按稳定 key 记忆） */
const expanded = reactive<Record<string, boolean>>({});
function toggle(key: string) {
  expanded[key] = !expanded[key];
}

/** 文本段走块级 markdown 渲染 */
function md(src: string): string {
  return renderMarkdown(src || "");
}

/** #201 C：文本段 markdown 结果缓存。此前模板内 md(segText(i)) 每次 patch 都全量
 *  parseMarkdown，配合 57 段 / 2.7 万字符的执行流，展开收起明显掉帧。 */
const renderedTextHtml = computed<string[]>(() =>
  props.segments.map((s) => (s.kind === "text" ? renderMarkdown(s.text || "") : "")),
);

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
/** #71 P1：工具调用整体折叠开关 */
const toolsCollapsed = ref(false);
/** #71 P1：序号徽标——按 segments 顺序为工具段计序号 */
function toolSeq(i: number): number {
  let n = 0;
  for (let k = 0; k < i; k++) if (props.segments[k].kind === "tool") n++;
  return n + 1;
}
/** #71 P1：人话命令说明——按 toolName 合成一行摘要 */
function toolSummary(seg: { toolName?: string; label: string; target?: string }): string {
  const t = seg.target || "";
  switch (seg.toolName) {
    case "bash":
    case "background_terminal": return "运行命令：" + t;
    case "write_file":
    case "write_files":
    case "apply_patch": return "写入文件：" + t;
    case "read_file":
    case "edit_file": return "读取/编辑文件：" + t;
    case "delete_file": return "删除文件：" + t;
    case "search":
    case "grep": return "搜索：" + t;
    case "web_search": return "联网检索：" + t;
    default: return seg.label + (t ? "：" + t : "");
  }
}

/** 末段是否为文本/思考（决定是否显示运行尾巴） */
const tailing = computed(() => {
  const last = props.segments[props.segments.length - 1];
  return last && (last.kind === "text" || last.kind === "thinking");
});

/** #47：从「向用户提问」段取某题答案文本（未回答显示占位） */
function answerTextOf(seg: SegAsk, q: AskQView): string {
  const a = seg.answers?.find((x) => x.qid === q.qid);
  return a ? a.answerText : "（待回答 / 超时占位）";
}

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

/** #71 P0：解析 unified diff 为带行号的着色行；支持「仅显示变更」折叠未变更区 */
interface DiffRow { type: "context" | "add" | "del"; text: string; oldNo?: number; newNo?: number }
function diffRows(diff: string): DiffRow[] {
  const out: DiffRow[] = [];
  let oldNo = 0, newNo = 0;
  for (const raw of diff.split("\n")) {
    if (raw.startsWith("--- ") || raw.startsWith("+++ ")) continue;
    if (raw.startsWith("@@")) {
      const m = raw.match(/^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/);
      if (m) { oldNo = parseInt(m[1], 10); newNo = parseInt(m[2], 10); }
      continue;
    }
    if (raw.startsWith("+")) out.push({ type: "add", text: raw.slice(1), newNo: newNo++ });
    else if (raw.startsWith("-")) out.push({ type: "del", text: raw.slice(1), oldNo: oldNo++ });
    else if (raw.startsWith(" ")) out.push({ type: "context", text: raw.slice(1), oldNo: oldNo++, newNo: newNo++ });
    else if (raw === "") out.push({ type: "context", text: "" });
  }
  return out;
}
/** #71 P0：仅显示变更开关 + 过滤后行集合 */
const showOnlyChanges = ref(false);
function fileRows(seg: SegFile): DiffRow[] {
  const rows = diffRows(seg.diff || "");
  return showOnlyChanges.value ? rows.filter((r) => r.type !== "context") : rows;
}

/** #76 P0：Diff 行文本高亮（保留增删底色，文本走共享 highlightCode） */
function hlLine(text: string, path?: string): string {
  return highlightCode(text, langByPath(path || ""));
}

/** #76 P0：复制文本到剪贴板 + 轻提示 */
async function copyText(text: string, what = "内容") {
  try {
    await navigator.clipboard.writeText(text);
    ElMessage.success(`已复制${what}`);
  } catch {
    ElMessage.warning("复制失败，请手动选择复制");
  }
}

/** #76 P2：输出块展开收起（超过 PREVIEW_LINES 行才显示切换） */
const OUT_PREVIEW_LINES = 20;
const outExpanded = reactive<Record<string, boolean>>({});
function outLines(seg: SegTool): string[] {
  return (seg.output || "").split("\n");
}
function outTruncated(seg: SegTool): boolean {
  return outLines(seg).length > OUT_PREVIEW_LINES;
}
function outView(seg: SegTool): string {
  const lines = outLines(seg);
  if (outExpanded[seg.id] || lines.length <= OUT_PREVIEW_LINES) return seg.output || "";
  return lines.slice(0, OUT_PREVIEW_LINES).join("\n") + "\n…（已折叠，点「展开全部」查看完整输出）";
}
function toggleOut(id: string) {
  outExpanded[id] = !outExpanded[id];
}

/** #76：模板用类型收窄辅助 —— 把 ExecSeg 联合按 kind 收窄为具体类型，供模板安全访问字段 */
function segAt(i: number): ExecSeg {
  return props.segments[i];
}
function segText(i: number): string {
  const s = props.segments[i];
  return s && s.kind === "text" ? (s as SegText).text : "";
}
function segTextStreaming(i: number): boolean {
  const s = props.segments[i];
  if (!s || s.kind !== "text" || !(s as SegText).streaming) return false;
  // #136：光标只渲染在最后一个流式文本段——历史回放/多段并存时避免双光标（用户截图实证两处闪烁）
  for (let j = i + 1; j < props.segments.length; j++) {
    const later = props.segments[j];
    if (later.kind === "text" && (later as SegText).streaming) return false;
  }
  return true;
}
function segThinkText(i: number): string {
  const s = props.segments[i];
  return s && s.kind === "thinking" ? (s as SegThinking).text : "";
}
function segMeta(i: number): Extract<ExecSeg, { kind: "meta" }> {
  return props.segments[i] as Extract<ExecSeg, { kind: "meta" }>;
}
function toolAt(i: number): SegTool {
  return props.segments[i] as SegTool;
}
function segFile(i: number): SegFile {
  return props.segments[i] as SegFile;
}
function segAsk(i: number): SegAsk {
  return props.segments[i] as SegAsk;
}
/** 文件段标头：只显示文件名（路径过长时保留末两段） */
function shortPath(path: string): string {
  const parts = (path || "").split(/[\\/]/).filter(Boolean);
  return parts.length > 2 ? "…/" + parts.slice(-2).join("/") : (path || "");
}

/** #76 P1：按「文本段为界」把 segments 切成工具折叠组
 *  - 组内 = 连续出现的 tool 段（遇 text/thinking/meta/file/ask 断开）
 *  - 返回有序「渲染块」：{kind:'seg', idx} 或 {kind:'group', ids:[...]}
 *  这样每个「文本段 + 其后的一组工具」自然成组、可独立折叠。
 */
type RenderBlock =
  // #266（二次审查 P2-2）：key 为段对象稳定标识（WeakMap 分配），finalizeStream 过滤段后 idx 位移不影响折叠态
  | { kind: "seg"; idx: number; key: string }
  | { kind: "group"; gid: string; indices: number[] };

/** #266：给段对象分配跨 rAF / 跨 finalize 稳定的 key（对象引用不变，filter 保留原对象）。 */
const segKeyMap = new WeakMap<object, string>();
let segKeySeq = 0;
function segKeyOf(seg: unknown): string {
  if (!seg || typeof seg !== "object") return "?";
  const obj = seg as object;
  let k = segKeyMap.get(obj);
  if (!k) { k = "seg" + (++segKeySeq); segKeyMap.set(obj, k); }
  return k;
}

const groupCollapsed = reactive<Record<string, boolean>>({});

/**
 * #251（扫描 P2-1）：过程区分组改为 rAF 节流快照。
 * 旧实现是 computed 直接依赖 props.segments，639 条事件的长轮里每个 chunk 都全量 O(n)
 * 重建分组并触发模板 diff，是「卡住」观感的直接来源。现在流式期间每帧最多重建一次；
 * 非流式（历史回放/收尾）立即同步重建，保证最终状态不滞后。
 */
function buildProcessBlocks(): RenderBlock[] {
  const blocks: RenderBlock[] = [];
  const segs = props.segments;
  let i = 0;
  while (i < segs.length) {
    if (segs[i].kind === "tool") {
      const indices: number[] = [];
      const start = i;
      while (i < segs.length && segs[i].kind === "tool") { indices.push(i); i++; }
      // #266：gid 基于组内首个工具段的稳定 key，不再用 start 下标（finalize 删段后 start 会位移）。
      const gid = "g_" + segKeyOf(segs[start]);
      blocks.push({ kind: "group", gid, indices });
    } else {
      const s = segs[i];
      // #185：过程区 = 工具组 + 非文本段 + 被降级为 process 的文本段；
      // 正文段（answer）渲染在过程区下方，收起过程区时不受影响。
      if (s.kind !== "text" || s.channel === "process") blocks.push({ kind: "seg", idx: i, key: segKeyOf(s) });
      i++;
    }
  }
  return blocks;
}

const processBlockSnapshot = ref<RenderBlock[]>([]);
let processRaf = 0;
function flushProcessBlocks() {
  if (processRaf) {
    cancelAnimationFrame(processRaf);
    processRaf = 0;
  }
  processBlockSnapshot.value = buildProcessBlocks();
}
watch(
  () => props.segments,
  () => {
    if (!props.streaming) {
      flushProcessBlocks();
      return;
    }
    if (processRaf) return;
    processRaf = requestAnimationFrame(() => {
      processRaf = 0;
      processBlockSnapshot.value = buildProcessBlocks();
    });
  },
  { immediate: true, deep: true },
);
const processBlocks = computed<RenderBlock[]>(() => processBlockSnapshot.value);

/** #185：正文段（answer 通道）按序拼成一篇连续 markdown —— 跨工具调用不再被拆断 */
const answerSegs = computed<SegText[]>(() =>
  props.segments.filter((s): s is SegText => s.kind === "text" && s.channel !== "process"),
);
const answerText = computed(() => answerSegs.value.map((s) => s.text).join("\n\n").trim());
const answerStreaming = computed(() => answerSegs.value.some((s) => !!s.streaming));

/**
 * #190：正文 HTML 用 rAF 节流重算。
 * 正文现在是「一整篇报告」，流式期间每个 chunk 都全量 parseMarkdown 一遍会退化成 O(n²)，
 * 长报告（几万字）会明显掉帧。改为每帧最多解析一次；流式结束立刻 flush 最后一帧。
 */
const answerHtml = ref("");
let answerRaf = 0;
function flushAnswerHtml() {
  if (answerRaf) {
    cancelAnimationFrame(answerRaf);
    answerRaf = 0;
  }
  answerHtml.value = md(answerText.value);
}
watch(
  [answerText, answerStreaming],
  () => {
    if (!answerStreaming.value) {
      flushAnswerHtml();
      return;
    }
    if (answerRaf) return;
    answerRaf = requestAnimationFrame(() => {
      answerRaf = 0;
      answerHtml.value = md(answerText.value);
    });
  },
  { immediate: true },
);
onBeforeUnmount(() => {
  if (answerRaf) cancelAnimationFrame(answerRaf);
  if (processRaf) cancelAnimationFrame(processRaf);
});

/** 组内失败计数（用于组标题「其中 M 次失败」） */
function groupFailed(indices: number[]): number {
  return indices.filter((k) => {
    const s = props.segments[k];
    return s.kind === "tool" && s.status === "error";
  }).length;
}
function toggleGroup(gid: string) {
  groupCollapsed[gid] = !groupCollapsed[gid];
}
</script>

<style scoped>
.flow {
  display: flex;
  flex-direction: column;
  position: relative;
  padding-left: 4px;
}
/* #185：过程区（可折叠）与正文区分离；正文不参与折叠 */
.flow-process {
  display: flex;
  flex-direction: column;
}
.answer-body {
  margin-top: 2px;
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
.tool-idx {
  flex-shrink: 0;
  width: 18px; height: 18px;
  border-radius: 50%;
  background: rgba(64, 158, 255, 0.16);
  color: var(--accent, #409eff);
  font-size: 10px; font-weight: 700;
  display: inline-flex; align-items: center; justify-content: center;
}
.tool-sub {
  font-size: 11px;
  color: var(--text-muted);
  font-family: var(--font-mono, monospace);
  padding: 1px 0 2px 26px;
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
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
.kv-pre.out {
  color: var(--text-secondary);
  min-height: calc(6 * 1.5em); /* 文件输出块 line-height 1.5，固定 6 行高度 */
}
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
  max-height: 320px;
  overflow: auto;
  border: 1px solid var(--border, #e4e7ed);
  border-radius: 6px;
  background: var(--bg-input, #fafafa);
  font-family: var(--font-mono, monospace);
  font-size: 11.5px;
}
.fd-toolbar { display: flex; align-items: center; gap: 8px; padding: 3px 8px; border-bottom: 1px solid var(--border, #e4e7ed); background: rgba(255,255,255,0.04); }
.fd-stat { font-size: 11px; color: var(--text-muted); font-family: var(--font-mono, monospace); }
.fd-toggle { margin-left: auto; border: 1px solid var(--border, #e4e7ed); background: transparent; color: var(--text-secondary); border-radius: 5px; padding: 1px 8px; font-size: 11px; cursor: pointer; }
.fd-toggle.on { background: var(--accent, #409eff); border-color: var(--accent, #409eff); color: #fff; }
.drow { display: grid; grid-template-columns: 42px 42px 10px 1fr; gap: 0 6px; padding: 0 8px; white-space: pre-wrap; word-break: break-all; font-family: var(--font-mono, monospace); }
.drow.add { background: rgba(103, 194, 58, 0.12); color: #2e7d32; }
.drow.del { background: rgba(245, 108, 108, 0.12); color: #c0392b; }
.dno { color: var(--text-muted); text-align: right; opacity: 0.65; user-select: none; }
.dsign { width: 10px; flex-shrink: 0; color: var(--text-muted); text-align: center; }
.dtext { min-width: 0; }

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

/* 执行工具聚合摘要行（#71 P1：可点击整体折叠工具调用） */
.flow-head {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  color: var(--text-secondary);
  padding: 0 2px 4px;
  background: none;
  border: none;
  border-radius: 6px;
  cursor: pointer;
  text-align: left;
  width: 100%;
}
.flow-head:hover { background: var(--bg-secondary, #f5f7fa); }
.flow-head .fh-fail { color: #f56c6c; }
.fh-caret { color: var(--text-muted); transition: transform 0.15s; flex-shrink: 0; }
.fh-caret.open { transform: rotate(90deg); }
.flow-head.collapsed .fh-caret { transform: rotate(0deg); }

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
/* 提问段（#47）：内联回显「向用户提问 + 回答」 */
.seg-ask { background: rgba(64, 158, 255, 0.05); border-radius: 6px; padding: 2px 0; }
.g-dot.ask { background: #409eff; }
.ask-row {
  display: flex;
  align-items: center;
  gap: 6px;
  width: 100%;
  background: none;
  border: none;
  padding: 3px 4px;
  border-radius: 6px;
  cursor: pointer;
  text-align: left;
}
.ask-row:hover { background: var(--bg-secondary, #f5f7fa); }
.ask-ic { color: #409eff; flex-shrink: 0; }
.ask-title { font-weight: 600; color: var(--text-primary); font-size: 12px; }
.ask-state { margin-left: auto; font-size: 11px; color: var(--text-muted); }
.ask-state.awaiting { color: #e6a23c; }
.ask-detail { margin: 2px 0 6px 24px; display: flex; flex-direction: column; gap: 6px; }
.ask-item { font-size: 12px; line-height: 1.5; }
.ask-q { color: var(--text-primary); font-weight: 500; }
.qidx { color: var(--text-muted); margin-right: 4px; }
.badge-sup {
  margin-left: 6px;
  font-size: 10px;
  padding: 0 5px;
  border-radius: 3px;
  background: rgba(230, 162, 60, 0.18);
  color: #e6a23c;
}
.ask-a { color: var(--text-secondary); padding-left: 14px; }

/* ===== #76 新增样式 ===== */

/* 工具折叠组（按文本段为界） */
.tool-group { margin: 1px 0; }
.tg-head {
  display: flex;
  align-items: center;
  gap: 6px;
  width: 100%;
  background: none;
  border: none;
  padding: 1px 4px;
  border-radius: 6px;
  cursor: pointer;
  text-align: left;
  font-size: 11.5px;
  color: var(--text-muted);
}
.tg-head:hover { background: var(--bg-secondary, #f5f7fa); }
.tg-caret { color: var(--text-muted); transition: transform 0.15s; flex-shrink: 0; }
.tg-caret.open { transform: rotate(90deg); }
.tg-title { font-weight: 600; color: var(--text-secondary); }
.tg-fail { color: #f56c6c; }
.tg-body { padding-left: 2px; border-left: 1px dashed var(--border, #e4e7ed); margin-left: 6px; }

/* 行内复制（入参/输出/文件标头） */
.kv-copy,
.fd-copy {
  margin-left: 8px;
  border: 1px solid var(--border, #e4e7ed);
  background: transparent;
  color: var(--text-muted);
  border-radius: 4px;
  padding: 0 6px;
  font-size: 10.5px;
  cursor: pointer;
  line-height: 1.6;
}
.kv-copy:hover,
.fd-copy:hover { color: var(--accent, #409eff); border-color: var(--accent, #409eff); }
/* 输出块「展开全部/收起」 */
.kv-expand {
  margin-top: 4px;
  border: 1px dashed var(--border, #e4e7ed);
  background: transparent;
  color: var(--text-secondary);
  border-radius: 5px;
  padding: 2px 10px;
  font-size: 11px;
  cursor: pointer;
}
.kv-expand:hover { color: var(--accent, #409eff); border-color: var(--accent, #409eff); }

/* 文件 diff 标头（片段标头：文件名 + 统计 + 复制 + 仅显示变更） */
.fd-name {
  font-size: 11px;
  color: var(--text-secondary);
  font-weight: 600;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  max-width: 46%;
}
.fd-copy { margin-left: 0; }

/* 展开态：固定最小 6 行（思考块 line-height 1.6），超出限高与滚动统一交给 .scroll-body */
.think-expanded-body {
  min-height: calc(6 * 1.6em);
}

/* 统一滚动正文：思考展开态与文件输出共用——各块按自身 line-height 覆写 min-height 固定 6 行，
   最高 360px 超出滚动，让短内容也有稳定高度、长内容不出格。 */
.scroll-body {
  max-height: 360px;
  overflow-y: auto;
}

/* v-html 注入的语法高亮 span（scoped 下需 :deep 才能命中运行时生成的节点） */
:deep(.cm) { color: #7a8a99; font-style: italic; }
:deep(.str) { color: #3a9d5d; }
:deep(.num) { color: #c77d00; }
:deep(.kw) { color: #9b4fbf; font-weight: 600; }
:deep(.lit) { color: #c77d00; }
:deep(.fn) { color: #3572d9; }
</style>
<style>
/* #222：结论区展开/收起控件（独立于 scoped 块，teleport/全局均生效） */
.answer-fold {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 6px 10px;
  font-size: 12px;
  color: var(--text-secondary);
  background: var(--bg-input);
  border: 1px dashed var(--border);
  border-radius: 6px;
  cursor: pointer;
  max-width: 100%;
}
.answer-fold:hover { color: var(--text-primary); border-color: var(--accent); }
.answer-fold-back {
  margin-top: 6px;
  font-size: 11px;
  color: var(--text-muted);
  background: transparent;
  border: none;
  cursor: pointer;
}
.answer-fold-back:hover { color: var(--accent); }
</style>
