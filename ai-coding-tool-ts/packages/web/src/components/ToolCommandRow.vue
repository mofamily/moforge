<template>
  <div class="tc-row" :class="`st-${toolCall.status}`">
    <div class="tc-head" @click="open = !open">
      <span class="tc-caret">{{ open ? '▾' : '▸' }}</span>
      <span class="tc-status-icon">{{ statusIcon }}</span>
      <span class="tc-name">{{ toolCall.toolName }}</span>
      <span class="tc-summary" :title="fullSummary">{{ summary }}</span>
      <span class="tc-status-pill" :class="`sp-${toolCall.status}`">{{ statusLabel }}</span>
      <button
        v-if="canRerun"
        class="tc-rerun"
        :title="rerunning ? '重跑中…' : '重新执行这一步（↻）'"
        :disabled="rerunning"
        @click.stop="rerun"
      >{{ rerunning ? '⟳' : '↻' }}</button>
    </div>
    <div v-if="open" class="tc-detail">
      <div v-if="toolCall.inputText" class="tc-section">
        <div class="tc-section-title">入参</div>
        <pre class="tc-io">{{ toolCall.inputText }}</pre>
      </div>
      <div v-if="hasResponse" class="tc-section">
        <div class="tc-section-title">{{ toolCall.errorText ? '错误' : 'Response' }}</div>
        <pre class="tc-io" :class="{ 'is-error': !!toolCall.errorText }">{{ previewText }}</pre>
        <button v-if="truncated" class="tc-expand" @click.stop="showAll = !showAll">
          {{ showAll ? '▲ 收起' : `▼ 展开全部（共 ${totalLines} 行）` }}
        </button>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from "vue";
import { ElMessage } from "element-plus";
import type { TimelineToolCallItem } from "../types/timeline";
import { useSessionStore } from "../stores/session";

/**
 * ToolCommandRow —— 子命令行级工具调用展示（§6.6 / §4.1 行内命令）。
 * 单条工具调用渲染为一行「命令卡」：状态色左侧条 + 状态图标 + 工具名 + 一行摘要 + 状态胶囊；
 * 可展开查看入参与 Response 预览（默认前 20 行，超出可「展开全部」）。
 * 运行中（running）默认展开，便于实时观察。
 */
const props = defineProps<{ toolCall: TimelineToolCallItem }>();

const PREVIEW_LINES = 20;

const open = ref(props.toolCall.status === "running");
const showAll = ref(false);

const sessionStore = useSessionStore();
const rerunning = ref(false);

/** 只有已完成（成功/失败）且有入参的工具调用才允许单步重跑（§6.7 ↻） */
const canRerun = computed(
  () => props.toolCall.status !== "running" && !!props.toolCall.inputText,
);

/** 单步重跑：把同一工具 + 同一入参重新丢给后端执行（agent.runSingleTool） */
async function rerun() {
  if (rerunning.value) return;
  const sid = sessionStore.activeSessionId;
  if (!sid) {
    ElMessage.warning("当前没有活动会话，无法重跑");
    return;
  }
  let params: unknown = {};
  try {
    params = props.toolCall.inputText ? JSON.parse(props.toolCall.inputText) : {};
  } catch {
    ElMessage.error("入参不是合法 JSON，无法重跑");
    return;
  }
  rerunning.value = true;
  try {
    const res = await fetch("/api/chat/tool-rerun", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ sessionId: sid, toolName: props.toolCall.toolName, params }),
    });
    if (!res.ok) {
      const e = await res.json().catch(() => ({}));
      ElMessage.error("重跑失败：" + (e.error || res.status));
    }
    // 成功后事件流经 WS 回灌 timeline，无需在此处理返回值
  } catch (e: any) {
    ElMessage.error("重跑失败：" + (e?.message || e));
  } finally {
    rerunning.value = false;
  }
}

const statusIcon = computed(() => {
  switch (props.toolCall.status) {
    case "success": return "✓";
    case "error": return "✗";
    default: return "●";
  }
});
const statusLabel = computed(() => {
  switch (props.toolCall.status) {
    case "success": return "成功";
    case "error": return "失败";
    default: return "执行中";
  }
});

/** 从入参 JSON 提取关键信息（路径/命令/URL/匹配词）作为一行摘要 */
const fullSummary = computed(() => {
  const raw = props.toolCall.inputText;
  if (!raw) return "";
  try {
    const args = JSON.parse(raw);
    const v =
      args.command ?? args.filePath ?? args.path ?? args.url ?? args.pattern ??
      args.query ?? args.content ?? args.code ?? "";
    if (typeof v === "string" && v) return v.replace(/\s+/g, " ").trim();
    return JSON.stringify(args);
  } catch {
    return raw.replace(/\s+/g, " ").trim();
  }
});
const summary = computed(() => {
  const s = fullSummary.value;
  return s.length > 60 ? s.slice(0, 60) + "…" : s;
});

const hasResponse = computed(() => !!(props.toolCall.outputText || props.toolCall.errorText));
const responseText = computed(() => props.toolCall.errorText || props.toolCall.outputText || "");
const responseLines = computed(() => responseText.value.split("\n"));
const totalLines = computed(() => responseLines.value.length);
const truncated = computed(() => totalLines.value > PREVIEW_LINES);
const previewText = computed(() =>
  showAll.value || !truncated.value
    ? responseText.value
    : responseLines.value.slice(0, PREVIEW_LINES).join("\n"),
);
</script>

<style scoped>
.tc-row {
  border: 1px solid var(--border);
  border-left: 3px solid var(--border);
  border-radius: 8px;
  background: var(--bg-input);
  overflow: hidden;
  transition: border-color var(--transition), background var(--transition);
}
.tc-row.st-success { border-left-color: var(--success); }
.tc-row.st-error { border-left-color: var(--danger); }
.tc-row.st-running {
  border-left-color: var(--accent);
  background: rgba(var(--accent-rgb), 0.05);
}
.tc-row:hover { border-color: var(--text-muted); }

.tc-head {
  display: flex;
  align-items: center;
  gap: 7px;
  padding: 6px 10px;
  cursor: pointer;
  user-select: none;
  font-size: 12px;
}
.tc-caret {
  font-size: 10px;
  color: var(--text-muted);
  width: 10px;
  flex-shrink: 0;
}
.tc-status-icon {
  font-size: 11px;
  width: 14px;
  text-align: center;
  flex-shrink: 0;
}
.st-success .tc-status-icon { color: var(--success); }
.st-error .tc-status-icon { color: var(--danger); }
.st-running .tc-status-icon { color: var(--accent); animation: tc-pulse 1.2s infinite; }
.tc-name {
  font-weight: 700;
  color: var(--text-primary);
  font-family: var(--font-mono);
  flex-shrink: 0;
}
.tc-summary {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--text-muted);
  font-family: var(--font-mono);
  font-size: 11px;
}
.tc-status-pill {
  font-size: 10px;
  font-weight: 700;
  padding: 1px 8px;
  border-radius: 999px;
  flex-shrink: 0;
  white-space: nowrap;
}
.sp-success { background: rgba(var(--success-rgb), 0.14); color: var(--success); }
.sp-error { background: rgba(var(--danger-rgb), 0.14); color: var(--danger); }
.sp-running { background: rgba(var(--accent-rgb), 0.14); color: var(--accent); }
.tc-rerun {
  flex-shrink: 0;
  border: 1px solid var(--border);
  background: transparent;
  color: var(--text-muted);
  border-radius: 5px;
  width: 22px;
  height: 22px;
  line-height: 1;
  font-size: 12px;
  cursor: pointer;
  padding: 0;
}
.tc-rerun:hover:not(:disabled) {
  color: var(--accent);
  border-color: var(--accent);
}
.tc-rerun:disabled { opacity: 0.5; cursor: default; animation: tc-spin 1s linear infinite; }
@keyframes tc-spin { to { transform: rotate(360deg); } }

.tc-detail {
  border-top: 1px solid var(--border);
  padding: 8px 10px;
  background: var(--bg-primary);
}
.tc-section {
  margin-bottom: 8px;
}
.tc-section:last-child {
  margin-bottom: 0;
}
.tc-section-title {
  font-size: 10px;
  font-weight: 700;
  letter-spacing: 0.04em;
  color: var(--text-muted);
  text-transform: uppercase;
  margin-bottom: 4px;
}
.tc-io {
  margin: 0;
  padding: 7px 9px;
  font-family: var(--font-mono);
  font-size: 11px;
  line-height: 1.5;
  color: var(--text-secondary);
  background: var(--bg-input);
  border: 1px solid var(--border);
  border-radius: 6px;
  white-space: pre-wrap;
  word-break: break-word;
  max-height: 240px;
  overflow: auto;
}
.tc-io.is-error {
  color: var(--danger);
  border-color: rgba(var(--danger-rgb), 0.35);
  background: rgba(var(--danger-rgb), 0.06);
}
.tc-expand {
  margin-top: 5px;
  border: none;
  background: none;
  color: var(--accent);
  font-size: 11px;
  cursor: pointer;
  padding: 0;
}
.tc-expand:hover {
  text-decoration: underline;
}
@keyframes tc-pulse {
  0%, 100% { opacity: 1; }
  50% { opacity: 0.3; }
}
</style>
