<template>
  <div class="task-summary-card" :class="summaryClass">
    <div class="tsc-head">
      <span class="tsc-icon">✅</span>
      <span class="tsc-title">本轮对话总结</span>
      <span v-if="outcomeFlag" class="tsc-flag">{{ outcomeFlag }}</span>
      <span v-else-if="!goalAchieved" class="tsc-flag">未完全达成</span>
    </div>

    <div class="tsc-overview markdown-body" v-html="overviewHtml" />

    <div class="tsc-stats">
      <span>总计 {{ summary.stats.total }}</span>
      <span class="stat-ok">完成 {{ summary.stats.done }}</span>
      <span v-if="summary.stats.failed" class="stat-bad">失败 {{ summary.stats.failed }}</span>
      <span v-if="summary.stats.skipped" class="stat-skip">跳过 {{ summary.stats.skipped }}</span>
    </div>

    <div v-if="summary.sections && summary.sections.length" class="tsc-sections">
      <div
        v-for="(sec, i) in summary.sections"
        :key="i"
        class="tsc-section"
        :class="`sev-${sec.severity}`"
      >
        <div class="tsc-sec-title">{{ severityLabel(sec.severity) }} · {{ sec.title }}</div>
        <div class="tsc-sec-detail markdown-body" v-html="md(sec.detail)" />
      </div>
    </div>

    <div v-if="summary.decisions && summary.decisions.length" class="tsc-decisions">
      <div class="tsc-dec-head">待你决策</div>
      <ul class="tsc-dec-list">
        <li v-for="(d, i) in summary.decisions" :key="i">{{ d }}</li>
      </ul>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from "vue";
import type { TaskSummary } from "@ai-tool/core";
import { renderMarkdown } from "../utils/markdown";

/**
 * TaskSummaryCard —— 对话区「本轮对话总结」卡片（G4，§4.1.3）。
 * 替代原先只有「共 N 步/完成 N」的纯文本总结：展示 overview + 步骤统计 + 分节明细，
 * 让用户一眼看到本轮到底做了什么、完成与否、有哪些改进建议（用户反馈要求「对话总结」而非步数）。
 */
const props = defineProps<{ summary: TaskSummary }>();

const goalAchieved = computed(() => !/未完全达成/.test(props.summary.overview));
const summaryClass = computed(() => (goalAchieved.value ? "ok" : "warn"));
/** #31：终态标注（取消 / 异常中断）；正常完成返回空串，走原「未完全达成」分支 */
const outcomeFlag = computed(() => {
  const o = props.summary.outcome;
  return o === "cancelled" ? "已取消" : o === "error" ? "异常中断" : "";
});

/**
 * overview / detail 现由大模型生成，可能含 markdown（表格/列表/代码/标题）。
 * 统一按 markdown 渲染（renderMarkdown 内部已 escapeHtml + 链接白名单，防 XSS）。
 */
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
</style>
