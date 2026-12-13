<template>
  <div v-if="segments.length" class="flow">
    <!-- #185：过程区（可折叠）。工具/思考/文件/元信息/过程旁白都在这里，收起时只收这一区，
         正文（下方 answer）永不随之隐藏 —— 修复「有工具就产卡、卡把正文顶替掉」。 -->
    <div v-if="!processCollapsed" class="flow-process">
    <!-- 聚合摘要：本轮共执行多少次工具、其中多少次失败（#286 起纯展示，不再折叠工具组） -->
    <!-- #286：顶部为纯汇总展示，不再控制工具调用显隐；工具调用组按发生位置作为独立步骤节点渲染 -->
    <div v-if="toolStats.total" class="flow-head">
      <span>执行工具 {{ toolStats.total }} 次</span>
      <span v-if="toolStats.failed" class="fh-fail">，其中 {{ toolStats.failed }} 次失败</span>
    </div>

    <template v-for="block in processBlocks" :key="block.kind === 'seg' ? 's' + block.key : block.gid">
      <!-- ============ 工具折叠组（#76 P1：按文本段为界切分，组内可整体折叠） ============ -->
      <template v-if="block.kind === 'group'">
        <div class="tool-group">
          <button class="tg-head" :class="{ collapsed: groupCollapsed[block.gid] }" @click="toggleGroup(block.gid)">
            <el-icon class="tg-caret" :class="{ open: !groupCollapsed[block.gid] }"><ArrowRight /></el-icon>
            <span class="meta-status" :class="'s-' + groupStatus(block.indices)">
              <el-icon v-if="groupStatus(block.indices) === 'running'" class="is-loading"><Loading /></el-icon>
              <el-icon v-else-if="groupStatus(block.indices) === 'error'"><CircleCloseFilled /></el-icon>
              <el-icon v-else-if="groupStatus(block.indices) === 'awaiting'"><Clock /></el-icon>
              <el-icon v-else-if="groupStatus(block.indices) === 'rejected'"><CircleClose /></el-icon>
              <el-icon v-else><CircleCheckFilled /></el-icon>
            </span>
            <el-icon class="tg-ic"><Tools /></el-icon>
            <span class="tg-title">工具调用 {{ block.indices.length }} 次</span>
            <span v-if="groupFailed(block.indices)" class="tg-fail">，其中 {{ groupFailed(block.indices) }} 次失败</span>
          </button>
          <div v-if="!groupCollapsed[block.gid]" class="tg-body">
            <!-- 组内工具段（沿用 #71 单行样式 + 序号徽标） -->
            <div
              v-for="k in block.indices"
              :key="'tool' + toolAt(k).id"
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
                <!-- #1210：移除 tool-sub——上面 tool-row 已显示 label + target + status，
                     下方再显示一遍「调用工具：env_check」属重复渲染（用户实测截图确认）。 -->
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
        <div v-else-if="segAt(block.idx).kind === 'thinking'" class="seg seg-think" :class="{ 'is-nested': block.nested }">
          <span v-if="block.nested" class="think-branch" aria-hidden="true" />
          <span class="gutter"><i class="g-dot think" /></span>
          <div class="body">
            <button class="toggle" @click="toggle('think:' + block.key)">
              <el-icon class="caret-ic" :class="{ open: expanded['think:' + block.key] }"><ArrowRight /></el-icon>
              <span>深度思考</span>
              <!-- #1210-2：删掉「上一次模型调用返回的推理(reasoning_content)…」这句开发者注释式说明，
                   它不该出现在普通界面。层级由缩进 + 连接线 + 状态词表达即可。 -->
              <span class="think-state">{{ thinkStateText(block.idx) }}</span>
            </button>
            <div v-show="expanded['think:' + block.key]" class="think-body think-expanded-body scroll-body">{{ segThinkText(block.idx) }}</div>
          </div>
        </div>

        <!-- 元信息段（费用信息与深度思考同级：挂在「调用模型」下，视觉缩进一级） -->
        <div v-else-if="segAt(block.idx).kind === 'meta'" class="seg seg-meta" :class="[`m-${segMeta(block.idx).tag}`, { 'is-cost-orphan': segMeta(block.idx).tag === 'cost' }, { 'is-nested': segMeta(block.idx).tag === 'cost' }]">
          <span class="gutter"><i class="g-dot" :class="metaDot(segMeta(block.idx))" /></span>
          <div class="body">
            <div class="meta-row">
              <!-- #290：展开箭头与状态图标前置到行首，与「深度思考」等步骤在同一列点击 -->
              <button v-if="segMeta(block.idx).detail" class="meta-detail-toggle" @click="toggle('meta:' + block.key)">
                <el-icon class="caret-ic" :class="{ open: expanded['meta:' + block.key] }"><ArrowRight /></el-icon>
              </button>
              <span v-else class="meta-detail-placeholder" aria-hidden="true" />
              <span class="meta-status" :class="`s-${segMeta(block.idx).status || 'done'}`">
                <el-icon v-if="segMeta(block.idx).status === 'running'" class="is-loading"><Loading /></el-icon>
                <el-icon v-else-if="segMeta(block.idx).status === 'error'"><CircleCloseFilled /></el-icon>
                <el-icon v-else-if="segMeta(block.idx).status === 'awaiting'"><Clock /></el-icon>
                <el-icon v-else><CircleCheckFilled /></el-icon>
              </span>
              <el-icon v-if="segMeta(block.idx).tag === 'context'" class="meta-ic"><Search /></el-icon>
              <el-icon v-else-if="segMeta(block.idx).tag === 'plan'" class="meta-ic"><MapLocation /></el-icon>
              <el-icon v-else class="meta-ic"><Promotion /></el-icon>
              <span class="meta-label">{{ segMeta(block.idx).label }}</span>
              <span v-if="segMeta(block.idx).target" class="meta-target">{{ segMeta(block.idx).target }}</span>
            </div>
            <div v-if="segMeta(block.idx).detail && expanded['meta:' + block.key]" class="meta-detail">{{ segMeta(block.idx).detail }}</div>
            <div v-if="expanded['meta:' + block.key]" class="meta-detail-parts">
              <div v-for="(part, pi) in metaParts(block.idx)" :key="pi" class="meta-detail-part">
                <div class="kv-h">
                  {{ part.title }}（{{ part.kind === 'json' ? 'JSON' : '文本' }}）
                  <button class="kv-copy" @click.stop="copyText(part.content, part.title)">复制</button>
                </div>
                <pre class="kv-pre scroll-body">{{ part.content }}</pre>
              </div>
            </div>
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
        <button v-if="!answerExpanded" class="answer-fold" @click="toggleAnswer(true)">
          <el-icon class="caret-ic"><ArrowRight /></el-icon>
          <span>本轮正文已收起 · 点击展开原文</span>
        </button>
        <template v-else>
          <div class="markdown-body answer-body" v-html="answerHtml" />
          <button v-if="!streaming" class="answer-fold-back" @click="toggleAnswer(false)">收起正文</button>
          <span v-if="answerStreaming" class="caret" />
        </template>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, reactive, ref, watch } from "vue";
import {
  ArrowRight, Search, MapLocation, Promotion, EditPen, Loading, Clock, CircleCheckFilled, CircleCloseFilled, CircleClose, ChatDotRound, Tools,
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
  /** #185：过程区是否收起。只影响过程区；结论区展开策略见 #1209-5 */
  processCollapsed?: boolean;
  /** #1209-5：本轮是否已有「本轮执行」报告；有则正文默认收起 */
  hasRoundSummary?: boolean;
}>();

// #1209-5：用户新决策覆盖 #222——有「本轮执行」报告时正文默认收起（报告已是浓缩结论），
// 无报告（纯问答/无工具轮）仍默认展开正文。用户点击后完全手动控制。
const answerManuallyToggled = ref(false);
const answerExpanded = ref(!(props as any).hasRoundSummary);
watch(
  () => props.hasRoundSummary,
  (hasSummary, was) => {
    // #1209-5：总结通常在正文流式结束后才到达，仅靠 streaming watch 会漏掉这次状态切换。
    // 用户已手动展开/收起过时完全尊重用户选择。
    if (hasSummary !== was && !answerManuallyToggled.value) answerExpanded.value = !hasSummary;
  },
);
watch(
  () => props.streaming,
  (streaming) => {
    // 新一轮流式开始才重置；结束后不再覆盖用户手动选择。
    if (streaming) {
      answerManuallyToggled.value = false;
      answerExpanded.value = !props.hasRoundSummary;
    }
  },
);
function toggleAnswer(expanded: boolean) {
  answerManuallyToggled.value = true;
  answerExpanded.value = expanded;
}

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
/** #286：工具调用组按发生顺序独立渲染，顶部仅作汇总，不再全局折叠 */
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
// #1209-3：结构化详情（请求体 JSON / 模型输出文本）独立渲染。
function metaParts(i: number): Array<{ title: string; kind: "json" | "text"; content: string }> {
  const s = props.segments[i] as any;
  return Array.isArray(s?.detailParts) ? s.detailParts : [];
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
  | { kind: "seg"; idx: number; key: string; nested?: boolean }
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
  // #1210：历史数据兼容——旧版 error 会把开头的 planning 段覆盖成「运行出错」，
  // 造成错误显示在整轮第一行（且历史库里大量存在，改写入逻辑无法追溯）。
  // 这里在渲染层跳过这种段：真正的错误已在末尾 llm:* / run_error 段展示。
  const legacyPlanningErrorIdx = new Set<number>();
  segs.forEach((seg, idx) => {
    const m = seg as any;
    if (m.kind === "meta" && m.id === "planning" && (m.label === "运行出错" || m.label === "任务已暂停") && m.status === "error") {
      legacyPlanningErrorIdx.add(idx);
    }
  });
  // llm_call_result 与已有 llm:* 错误段重复时，跳过后者（保留更早的详细错误）
  const hasLlmError = segs.some((seg: any) => seg.kind === "meta" && String(seg.id || "").startsWith("llm:") && seg.status === "error");
  const legacyLlmResultIdx = new Set<number>();
  if (hasLlmError) {
    segs.forEach((seg, idx) => {
      const m = seg as any;
      if (m.kind === "meta" && m.id === "llm_call_result") legacyLlmResultIdx.add(idx);
    });
  }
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
      // #1210：跳过历史遗留的错误重复段（见函数头部说明）
      if (legacyPlanningErrorIdx.has(i) || legacyLlmResultIdx.has(i)) { i++; continue; }
      if (s.kind !== "text" || s.channel === "process") {
        const block: RenderBlock = { kind: "seg", idx: i, key: segKeyOf(s) };
        // #287：紧跟「调用模型」的推理段标为子节点——一次 LLM 调用产出 reasoning + 正文/工具，
        // 深度思考本就是这次调用的产物；视觉缩进归属，不再与调用模型平铺成两个独立节点。
        if (s.kind === "thinking" && i > 0) {
          const prev = segs[i - 1] as { kind?: string; tag?: string } | undefined;
          if (prev?.kind === "meta" && prev.tag === "llm") block.nested = true;
        }
        blocks.push(block);
      }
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
/** 工具组整体状态：有运行中→running；否则有失败→error；有待授权→awaiting；有已拒绝→rejected；其余 done */
function groupStatus(indices: number[]): SegStatus {
  const sts = indices.map((k) => (props.segments[k] as SegTool).status);
  if (sts.some((s) => s === "running")) return "running";
  if (sts.some((s) => s === "error")) return "error";
  if (sts.some((s) => s === "awaiting")) return "awaiting";
  if (sts.some((s) => s === "rejected")) return "rejected";
  return "done";
}
function toggleGroup(gid: string) {
  groupCollapsed[gid] = !groupCollapsed[gid];
}
</script>

<style scoped>
.flow {
  /* #286：思考展开态最多显示行数（将来接设置页只需改此处/动态覆写） */
  --think-max-lines: 10;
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
/* #287：深度思考作为「调用模型」的推理子节点——缩进 + 连接线，层级一眼可见 */
/* #1210-2：恢复层级缩进——深度思考是「调用模型」的子节点（一次 LLM 调用产出推理），
   必须缩进一级来表达级联关系。上一轮把它拉平到 23px 是错的，用户要的是层级递进而非全齐平。
   顶层（检索上下文/调用模型/工具组）箭头 23px，深度思考缩进 14px → 37px。 */
/* #1210-4：圆点必须留在 gutter 时间线列（x=308），否则脱离竖向时间轴。
   旧 margin-left:14px 把整个 seg 连同圆点一起右移，红框指出的就是这个错位。
   改为：seg 不移动，只让 .body 缩进 14px——圆点不动、箭头/文字缩进表达层级。 */
.seg-think.is-nested { position: relative; margin-left: 0; }
.seg-think.is-nested > .body { padding-left: 14px; }
/* 连接线只画在圆点与缩进后的 body 之间（gutter 右侧），不再跑到 seg 外面 */
.think-branch { display: none; }
.seg-think.is-nested > .gutter { position: relative; }
.seg-think.is-nested > .gutter::after {
  content: ""; position: absolute; left: 50%; top: 16px; width: 10px; height: 14px;
  border-left: 1px solid var(--border, #e4e7ed);
  border-bottom: 1px solid var(--border, #e4e7ed);
  border-bottom-left-radius: 4px;
  pointer-events: none;
}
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
/* #290：展开控件统一前置到行首，固定 14px 保证有无详情的行箭头对齐 */
.meta-detail-toggle {
  width: 14px; flex-shrink: 0; justify-content: center; padding: 0; background: none; border: none;
  color: var(--text-muted); cursor: pointer; display: inline-flex; align-items: center;
}
.meta-detail-placeholder { width: 14px; flex-shrink: 0; display: inline-block; }
.meta-detail-parts { display: flex; flex-direction: column; gap: 6px; margin-top: 6px; }
.meta-detail-part { border-left: 2px solid var(--accent, #409eff); background: var(--bg-secondary, #f5f7fa); border-radius: 4px; padding: 4px 8px; }
.meta-detail-part .kv-pre { max-height: calc(var(--think-max-lines, 10) * 1.6em); }
/* #1210：深度思考作为「调用模型」的子节点，视觉必须弱于父节点——
   旧 .toggle 12.5px + 紫色粗体比调用模型(12px)更大更抢眼，层级观感倒置。 */
.seg-think .toggle {
  font-size: 12px;
  font-weight: 500;
  color: var(--text-primary);
}
.seg-think.is-nested .toggle { color: var(--text-secondary); }
/* 历史独立计费段：视觉缩进并加左连接线，看起来挂在上方调用模型下 */
/* #1210-2：计费信息也是调用模型的子信息，与深度思考一致缩进一级表达层级 */
/* #1210-4：同深度思考——圆点留时间线，只缩进 body */
.seg-meta.is-cost-orphan { position: relative; margin-left: 0; }
.seg-meta.is-cost-orphan > .body { padding-left: 14px; }
/* 计费段不再隐藏时间线竖线，保证时间线连续 */
.seg-meta.is-cost-orphan > .gutter { position: relative; }
.seg-meta.is-cost-orphan > .gutter::after {
  content: ""; position: absolute; left: 50%; top: 12px; width: 10px; height: 12px;
  border-left: 1px solid var(--border, #e4e7ed);
  border-bottom: 1px solid var(--border, #e4e7ed);
  border-bottom-left-radius: 4px; pointer-events: none;
}
.meta-detail {
  margin: 4px 0 2px 2px; padding: 6px 8px;
  background: var(--bg-secondary, #f5f7fa); border-left: 2px solid var(--border, #e4e7ed);
  border-radius: 4px; font-size: 11.5px; line-height: 1.6; white-space: pre-wrap;
  color: var(--text-secondary); max-height: calc(var(--think-max-lines, 10) * 1.6em); overflow-y: auto;
}
/* #1210：错误文案等长标签不允许换行——旧版被后面的长 target 挤成「运行/出错」两行 */
.meta-label { font-weight: 600; color: var(--text-primary); white-space: nowrap; flex-shrink: 0; }
.meta-target {
  color: var(--text-secondary);
  font-family: var(--font-mono, monospace);
  font-size: 11.5px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.meta-status { display: flex; align-items: center; flex-shrink: 0; }
.meta-status.s-running { color: var(--accent, #409eff); }
.meta-status.s-done { color: #67c23a; }
.meta-status.s-error { color: #f56c6c; }
.meta-status.s-awaiting { color: #e6a23c; }
/* 状态图标直接用彩色实心图标（与工具行一致）。旧写法把图标设成「白底 + 白色前景」，
   白色背景上等于隐形——「检索上下文 / 调用模型」行的状态图标因此整块消失。 */
.meta-status.s-rejected { color: #909399; }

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
/* #1210：统一执行流各类节点的展开箭头占位宽度，消除「> 间距不一致」。
   meta 行用 .meta-detail-toggle/.placeholder（已 14px）；这里把深度思考的箭头也对齐到同一列。 */
.seg-think .toggle > .caret-ic {
  width: 14px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}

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
  width: 100%;
}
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
/* #286：工具调用组成为独立步骤节点（与深度思考/调用模型平级） */
/* #1210-5（2026-12-10）：工具调用组回归「顶层步骤」——工具调用是调用模型之后 Agent 的执行步骤，
   既不是调用模型的父级，也不该缩进成挂在正文下面的子节点。统一两级栅格：
   顶层（检索上下文 / 调用模型 / 工具调用）：箭头 27px、状态图标 47px、类型图标 65px、标题 83px；
   二级（深度思考 / 计费 / 工具项）：箭头 41px、内容 61px。
   圆点 ::before 与其他节点同款同位，::after 接续时间线竖线。 */
.tool-group { margin: 0; position: relative; padding: 3px 0 3px 23px; }
/* #1210：工具调用是「调用模型」之后 Agent 的执行步骤，与其他节点平级，
   不是父级章节。旧版这里用蓝色实心大圆点 + 粗体标题，视觉上像父节点，
   造成「工具调用是调用模型的父级」的错觉。改为与其他节点一致的普通小圆点。 */
.tool-group::before {
  content: ""; position: absolute; left: 2px; top: 8px;
  width: 9px; height: 9px; border-radius: 50%;
  background: var(--text-muted, #909399);
  border: 2px solid var(--bg-primary, #fff);
  box-shadow: 0 0 0 1px var(--border, #e4e7ed);
}
/* 时间线穿过工具组不断线：与 .seg::before 是同一条竖线 */
.tool-group::after {
  content: ""; position: absolute; left: 6px; top: 18px; bottom: -3px; width: 1px;
  background: var(--border, #e4e7ed);
}
.tool-group:last-child::after { display: none; }
.tg-head {
  display: flex;
  align-items: center;
  gap: 6px;
  width: 100%;
  background: none;
  border: none;
  /* #1210：去掉左 padding，与调用模型/深度思考的箭头列对齐 */
  padding: 1px 4px 1px 0;
  border-radius: 6px;
  cursor: pointer;
  text-align: left;
  font-size: 12px;
  color: var(--text-secondary);
}
.tg-head:hover { background: var(--bg-secondary, #f5f7fa); }
/* #1210：工具组箭头同样占 14px 并居中，与 meta/思考节点同一列 */
.tg-caret {
  color: var(--text-muted); transition: transform 0.15s; flex-shrink: 0;
  width: 14px; display: inline-flex; align-items: center; justify-content: center;
}
.tg-caret.open { transform: rotate(90deg); }
/* #1210：弱化为与「调用模型」行一致的普通标签，避免像父级标题 */
.tg-title { font-weight: 600; font-size: 12px; color: var(--text-primary); white-space: nowrap; flex-shrink: 0; }
.tg-ic { color: var(--text-muted); font-size: 12px; flex-shrink: 0; }
.tg-fail { color: #f56c6c; }
/* 工具项为二级内容：引导线落在二级箭头列（48px），序号徽标从 61px 起（与「深度思考」文字同列） */
.tg-body { margin-left: 21px; padding-left: 0; border-left: 1px solid var(--border, #e4e7ed); }
.tool-group .tg-body .tool-row { padding-left: 12px; }
.tool-group .tg-body .seg { gap: 0; }
.tool-group .tg-body .seg::before { display: none; }
.tool-group .tg-body .seg > .gutter { position: absolute; left: -7px; top: 12px; width: 13px; padding-top: 0; }
.tool-group .tg-body .seg .g-dot { width: 6px; height: 6px; border-width: 0; box-shadow: 0 0 0 2px var(--bg-primary, #fff); }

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

/* #286：思考展开态默认 1 行起、最多 THINK_MAX_LINES 行（见 .flow 变量），超出滚动。
      旧实现 min-height 6 行会让短思考出现大片空白。 */
.think-expanded-body {
  min-height: 1.6em;
}

/* 统一滚动正文：文件输出等沿用；思考展开态按行数覆写。 */
.scroll-body {
  max-height: 360px;
  overflow-y: auto;
}
.think-expanded-body.scroll-body {
  max-height: calc(var(--think-max-lines, 10) * 1.6em);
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
