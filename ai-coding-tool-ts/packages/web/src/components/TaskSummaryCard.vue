<template>
  <div class="task-summary-card" :class="[summaryClass, { 'empty-note': isEmptySummary }]">
    <template v-if="isEmptySummary">
      <div class="tsc-head">
        <span class="tsc-icon">⚠️</span>
        <span class="tsc-title">本轮执行</span>
      </div>
      <div class="tsc-empty-note">本轮未生成 AI 归纳（模型未返回或该轮无归纳内容），完整内容见上方对话正文。</div>
    </template>
    <template v-else>
    <div class="tsc-head">
      <span class="tsc-icon">{{ props.pending ? '⏳' : summary.unsummarized ? '⚠️' : '✅' }}</span>
      <span class="tsc-title">本轮执行</span>
      <span v-if="props.pending" class="tsc-flag pending">生成中</span>
      <span v-else-if="summary.unsummarized" class="tsc-flag">未归纳（模型返回异常，以下为本地摘录）</span>
      <span v-else-if="outcomeFlag" class="tsc-flag">{{ outcomeFlag }}</span>
      <span v-else-if="!goalAchieved" class="tsc-flag">未完全达成</span>
    </div>

    <!-- #41-问题1：总结是一次 LLM 调用、产出为 JSON 对象，无法增量渲染。
         生成期间先渲染骨架占位，避免「凭空蹦出一整块」的突兀感。
         #186：但 overview 已经在流式到达时必须**先渲染它**——此前 pending 一律只显示骨架，
         #105 做的增量回传在界面上等于不可见（用户看到的是「正在汇总」而不是逐字成型）。 -->
    <template v-if="props.pending && !summary.overview">
      <div class="tsc-skeleton">
        <div class="tsc-sk-line" style="width: 82%" />
        <div class="tsc-sk-line" style="width: 64%" />
        <div class="tsc-sk-line" style="width: 71%" />
      </div>
      <div class="tsc-sk-hint">正在汇总本轮结果…</div>
    </template>

    <template v-else-if="props.pending">
      <div class="tsc-overview markdown-body" v-html="overviewHtml" />
      <span class="tsc-caret" />
    </template>

    <template v-else>
    <div class="tsc-overview markdown-body" v-html="overviewHtml" />

    <div class="tsc-stats">
      <span>总计 {{ summary.stats.total }}</span>
      <span class="stat-ok">完成 {{ summary.stats.done }}</span>
      <span v-if="summary.stats.failed" class="stat-bad">失败 {{ summary.stats.failed }}</span>
      <span v-if="summary.stats.skipped" class="stat-skip">跳过 {{ summary.stats.skipped }}</span>
    </div>

    <!-- #233：明细（严重/完成/建议）默认收起。
         用户诉求：卡片顶部已有 LLM 归纳的结论（overview）与统计，「知道总结结果就够了」，
         具体明细（失败命令原文、大段核查结论、表格）默认铺开会把结论淹没、页面极长；
         需要时点开即可。**「待你决策」不收起** —— 那是需要用户响应的动作，必须一眼可见。 -->
    <div v-if="summary.sections && summary.sections.length" class="tsc-sections">
      <button class="tsc-sec-toggle" @click="sectionsOpen = !sectionsOpen">
        <span class="tsc-sec-caret">{{ sectionsOpen ? "▾" : "▸" }}</span>
        <span>{{ sectionsOpen ? "收起明细" : `展开明细（${summary.sections.length} 项）` }}</span>
      </button>
      <template v-if="sectionsOpen">
        <div
          v-for="(sec, i) in summary.sections"
          :key="i"
          class="tsc-section"
          :class="`sev-${sec.severity}`"
        >
          <div class="tsc-sec-title">{{ severityLabel(sec.severity) }} · {{ sec.title }}</div>
          <div class="tsc-sec-detail markdown-body" v-html="md(sec.detail)" />
        </div>
      </template>
    </div>

    <div v-if="summary.decisions && summary.decisions.length" class="tsc-decisions">
      <div class="tsc-dec-head">待你决策</div>
      <ul class="tsc-dec-list">
        <li v-for="(d, i) in summary.decisions" :key="i">{{ d }}</li>
      </ul>
    </div>
    </template>
    </template>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from "vue";
import type { TaskSummary } from "@ai-tool/core";
import { renderMarkdown } from "../utils/markdown";

/**
 * TaskSummaryCard —— 对话区「本轮对话总结」卡片（G4，§4.1.3）。
 * 替代原先只有「共 N 步/完成 N」的纯文本总结：展示 overview + 步骤统计 + 分节明细，
 * 让用户一眼看到本轮到底做了什么、完成与否、有哪些改进建议（用户反馈要求「对话总结」而非步数）。
 */
const props = withDefaults(defineProps<{ summary: TaskSummary; pending?: boolean }>(), {
  pending: false,
});

/** #233：明细区默认收起（结论直接可见，明细点开看）。 */
const sectionsOpen = ref(false);

const goalAchieved = computed(() => !/未完全达成/.test(props.summary.overview));
/** #41-问题1：生成中时用 pending 外观（不被 overview 为空误判为「已完成」） */
const summaryClass = computed(() => (props.pending ? "pending" : goalAchieved.value ? "ok" : "warn"));
/** #31：终态标注（取消 / 异常中断）；正常完成返回空串，走原「未完全达成」分支 */
const outcomeFlag = computed(() => {
  const o = props.summary.outcome;
  return o === "cancelled" ? "已取消" : o === "error" ? "异常中断" : "";
});

/**
 * overview / detail 现由大模型生成，可能含 markdown（表格/列表/代码/标题）。
 * 统一按 markdown 渲染（renderMarkdown 内部已 escapeHtml + 链接白名单，防 XSS）。
 */
/** #101-A 空总结判定：非生成中、且无 overview / 无分节 / 无决策 → 视为空卡（不再看 stats.total，避免「空正文+总计N」的空白卡） */
const isEmptySummary = computed(() => {
  if (props.pending) return false;
  const s = props.summary;
  const overview = (s.overview || "").trim();
  const secs = s.sections && s.sections.length ? s.sections.length : 0;
  const decs = s.decisions && s.decisions.length ? s.decisions.length : 0;
  // #101-A：不再要求 total===0——无正文/无分节/无决策即视为空卡，避免渲染出
  // 「空正文 + 总计N 完成N」的空白卡（用户反馈「同一个问题时而满卡、时而空卡」）。
  return !overview && secs === 0 && decs === 0;
});

const overviewHtml = computed(() => renderMarkdown(props.summary.overview || ""));
function md(src: string): string {
  return renderMarkdown(src || "");
}



function severityLabel(sev: string): string {
  switch (sev) {
    case "critical": return "严重";
    case "major": return "建议";
    case "minor": return "轻微";
    case "ok": return "完成";
    default: return sev;
  }
}
</script>

<style scoped>
.task-summary-card {
  margin: 8px 0;
  border: 1px solid var(--border);
  border-left: 3px solid var(--success, #16a34a);
  border-radius: 8px;
  background: var(--bg-secondary, var(--bg-input));
  overflow: hidden;
  max-width: 92%;
}
.task-summary-card.warn { border-left-color: var(--warning, #f59e0b); }

.tsc-head {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 12px;
  border-bottom: 1px solid var(--border);
  font-size: 13px;
  font-weight: 600;
  color: var(--text-primary);
}
.tsc-icon { font-size: 14px; }
.tsc-flag {
  margin-left: auto;
  font-size: 10px;
  font-weight: 700;
  padding: 1px 8px;
  border-radius: 999px;
  background: rgba(245, 158, 11, 0.14);
  color: var(--warning, #f59e0b);
}
.tsc-overview {
  padding: 8px 12px;
  font-size: var(--chat-font-size, 13px);
  line-height: 1.55;
  color: var(--text-primary);
  word-break: break-word;
}
/* #186：pending 期间 overview 已在流式到达 —— 用光标表示「还在写」 */
.tsc-caret {
  display: inline-block;
  width: 7px;
  height: 1em;
  margin: 0 0 4px 14px;
  vertical-align: text-bottom;
  background: var(--accent, #409eff);
  animation: tsc-blink 1s steps(2, start) infinite;
}
@keyframes tsc-blink {
  to { visibility: hidden; }
}
/* 总结正文/要点明细由大模型生成，含 markdown 时按块级样式渲染（表格/标题/列表/代码/引用） */
.tsc-overview :deep(p), .tsc-sec-detail :deep(p) { margin: 0.25em 0; }
.tsc-overview :deep(h1), .tsc-overview :deep(h2), .tsc-overview :deep(h3),
.tsc-overview :deep(h4), .tsc-overview :deep(h5), .tsc-overview :deep(h6),
.tsc-sec-detail :deep(h1), .tsc-sec-detail :deep(h2), .tsc-sec-detail :deep(h3),
.tsc-sec-detail :deep(h4), .tsc-sec-detail :deep(h5), .tsc-sec-detail :deep(h6) {
  color: var(--text-primary);
  font-weight: 700;
  margin: 0.5em 0 0.25em;
  line-height: 1.4;
}
.tsc-overview :deep(h3), .tsc-sec-detail :deep(h3) { font-size: 1.05em; }
.tsc-overview :deep(ul), .tsc-overview :deep(ol),
.tsc-sec-detail :deep(ul), .tsc-sec-detail :deep(ol) {
  margin: 0.25em 0 0.5em;
  padding-left: 1.4em;
}
.tsc-overview :deep(li), .tsc-sec-detail :deep(li) { margin-bottom: 2px; }
.tsc-overview :deep(code), .tsc-sec-detail :deep(code),
.tsc-overview :deep(.inline-code), .tsc-sec-detail :deep(.inline-code) {
  background: var(--bg-input);
  padding: 1px 5px;
  border-radius: 4px;
  font-family: var(--font-mono, monospace);
  font-size: 11.5px;
}
.tsc-overview :deep(pre), .tsc-sec-detail :deep(pre) {
  background: var(--bg-input);
  border: 1px solid var(--border);
  border-radius: 6px;
  padding: 6px 8px;
  overflow-x: auto;
  font-size: 11px;
  margin: 4px 0;
}
.tsc-overview :deep(blockquote), .tsc-sec-detail :deep(blockquote) {
  border-left: 3px solid var(--accent);
  padding: 2px 8px;
  margin: 4px 0;
  color: var(--text-secondary);
}
.tsc-overview :deep(table), .tsc-sec-detail :deep(table) {
  border-collapse: collapse;
  width: 100%;
  margin: 6px 0;
  font-size: 11.5px;
  display: block;
  overflow-x: auto;
}
.tsc-overview :deep(th), .tsc-overview :deep(td),
.tsc-sec-detail :deep(th), .tsc-sec-detail :deep(td) {
  border: 1px solid var(--border);
  padding: 3px 6px;
  text-align: left;
}
.tsc-overview :deep(th), .tsc-sec-detail :deep(th) {
  background: var(--bg-input);
  font-weight: 600;
  color: var(--text-primary);
}
.tsc-stats {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
  padding: 0 12px 8px;
  font-size: 10px;
  color: var(--text-muted);
}
.stat-ok { color: var(--success, #16a34a); }
.stat-bad { color: var(--danger, #dc2626); }
.stat-skip { color: var(--text-muted); }

.tsc-sections {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 4px 12px 12px;
}
/* #233：明细默认收起时的展开按钮 */
.tsc-sec-toggle {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  align-self: flex-start;
  margin: 2px 0;
  padding: 3px 8px;
  font-size: 12px;
  color: var(--text-secondary);
  background: none;
  border: 1px dashed var(--border);
  border-radius: 999px;
  cursor: pointer;
}
.tsc-sec-toggle:hover {
  color: var(--accent, #409eff);
  border-color: var(--accent, #409eff);
}
.tsc-sec-caret { font-size: 10px; line-height: 1; }
.tsc-section {
  border-left: 3px solid var(--text-muted);
  padding: 4px 8px;
  background: var(--bg-input);
  border-radius: 0 4px 4px 0;
}
.sev-critical { border-left-color: #dc2626; }
.sev-major { border-left-color: #f59e0b; }
.sev-minor { border-left-color: #eab308; }
.sev-ok { border-left-color: #16a34a; }

.tsc-sec-title {
  font-size: 11px;
  font-weight: 600;
  color: var(--text-primary);
  margin-bottom: 2px;
}
.tsc-sec-detail {
  font-size: calc(var(--chat-font-size, 13px) * 0.85);
  line-height: 1.5;
  color: var(--text-secondary);
  white-space: pre-wrap;
  word-break: break-word;
}

/* #31：结果报告 — 待你决策区块 */
.tsc-decisions {
  margin: 0 12px 12px;
  padding: 6px 10px;
  border: 1px solid var(--border);
  border-left: 3px solid var(--accent, #7c3aed);
  border-radius: 0 6px 6px 0;
  background: var(--bg-input);
}
.tsc-dec-head {
  font-size: 11px;
  font-weight: 600;
  color: var(--text-primary);
  margin-bottom: 3px;
}
.tsc-dec-list {
  margin: 0;
  padding-left: 1.2em;
  font-size: calc(var(--chat-font-size, 13px) * 0.85);
  line-height: 1.5;
  color: var(--text-secondary);
}
.tsc-dec-list li { margin-bottom: 2px; word-break: break-word; }

/* #41-问题1：总结生成中的骨架占位 */
.task-summary-card.pending { border-left-color: var(--accent, #7c3aed); }
.tsc-flag.pending {
  background: color-mix(in srgb, var(--accent, #7c3aed) 14%, transparent);
  color: var(--accent, #7c3aed);
}
.tsc-skeleton {
  display: flex;
  flex-direction: column;
  gap: 7px;
  padding: 10px 12px 4px;
}
.tsc-sk-line {
  height: 9px;
  border-radius: 5px;
  background: linear-gradient(90deg, var(--bg-input) 25%, var(--border) 37%, var(--bg-input) 63%);
  background-size: 400% 100%;
  animation: tsc-sk 1.4s ease infinite;
}
@keyframes tsc-sk {
  0% { background-position: 100% 50%; }
  100% { background-position: 0 50%; }
}
.tsc-sk-hint {
  padding: 2px 12px 10px;
  font-size: 11px;
  color: var(--text-muted);
}
/* 空总结（生成失败）兜底：不渲染空白统计卡，改为一行明确说明 */
.task-summary-card.empty-note { border-left-color: var(--warning, #f59e0b); }
.tsc-empty-note { padding: 6px 12px 10px; font-size: 12px; color: var(--text-muted); line-height: 1.5; }
</style>
