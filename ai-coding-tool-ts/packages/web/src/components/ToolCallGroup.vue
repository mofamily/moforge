<template>
  <div class="tcg">
    <template v-for="(group, gi) in groups" :key="gi">
      <!-- 折叠组：连续 ≥ threshold 个同名工具 → 一行「name ×N: 关键词」 -->
      <div v-if="group.collapsed" class="tcg-group">
        <div class="tcg-group-head" @click="toggleGroup(gi)">
          <span class="tcg-caret">{{ expandedGroups.has(gi) ? '▾' : '▸' }}</span>
          <span class="tcg-group-icon">{{ group.allSuccess ? '✓' : group.hasError ? '✗' : '●' }}</span>
          <span class="tcg-group-title">{{ group.name }} ×{{ group.items.length }}</span>
          <span class="tcg-group-keys">{{ group.keywords }}</span>
        </div>
        <div v-if="expandedGroups.has(gi)" class="tcg-group-body">
          <ToolCommandRow v-for="tc in group.items" :key="tc.toolCallId" :tool-call="tc" />
        </div>
      </div>
      <!-- 普通项：逐个行内命令行（v-else 与 v-for 不同级，避免 Vue3 同元素语义问题） -->
      <template v-else>
        <ToolCommandRow v-for="tc in group.items" :key="tc.toolCallId" :tool-call="tc" />
      </template>
    </template>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from "vue";
import type { TimelineToolCallItem } from "../types/timeline";
import ToolCommandRow from "./ToolCommandRow.vue";

/**
 * ToolCallGroup —— 同类工具智能折叠（§6.4 降噪）。
 * 把一步内的工具调用按「连续同名」分组：连续 ≥ collapseThreshold 个同名工具
 * 折叠为一行「toolName ×N: 词A / 词B / 词C」（关键词去重），点击展开看每一条；
 * 不足阈值的保持逐条行内命令行（ToolCommandRow）。
 */
const props = withDefaults(defineProps<{ toolCalls: TimelineToolCallItem[]; collapseThreshold?: number }>(), {
  collapseThreshold: 3,
});

const expandedGroups = ref<Set<number>>(new Set());

function toggleGroup(gi: number) {
  const next = new Set(expandedGroups.value);
  if (next.has(gi)) next.delete(gi);
  else next.add(gi);
  expandedGroups.value = next;
}

/** 从单条工具入参提取关键词（路径/命令/匹配词），用于折叠组的「词A/词B」摘要 */
function keywordOf(tc: TimelineToolCallItem): string {
  const raw = tc.inputText;
  if (!raw) return "";
  try {
    const args = JSON.parse(raw);
    const v = args.pattern ?? args.query ?? args.filePath ?? args.path ?? args.command ?? args.url ?? "";
    let s = typeof v === "string" ? v : JSON.stringify(args);
    s = s.replace(/\s+/g, " ").trim();
    // 路径类只取最后一段，命令类取首词，避免摘要过长
    if (s.includes("/") || s.includes("\\")) {
      const parts = s.split(/[/\\]/).filter(Boolean);
      s = parts[parts.length - 1] || s;
    }
    return s.length > 20 ? s.slice(0, 20) + "…" : s;
  } catch {
    return "";
  }
}

interface Group {
  collapsed: boolean;
  name: string;
  items: TimelineToolCallItem[];
  keywords: string;
  allSuccess: boolean;
  hasError: boolean;
}

/** 按「连续同名」分组并标记是否折叠 */
const groups = computed<Group[]>(() => {
  const out: Group[] = [];
  let i = 0;
  const list = props.toolCalls;
  while (i < list.length) {
    const name = list[i].toolName;
    let j = i;
    while (j < list.length && list[j].toolName === name) j++;
    const run = list.slice(i, j);
    const collapsed = run.length >= props.collapseThreshold;
    // 关键词去重，保持出现顺序
    const seen = new Set<string>();
    const kws: string[] = [];
    for (const tc of run) {
      const k = keywordOf(tc);
      if (k && !seen.has(k)) {
        seen.add(k);
        kws.push(k);
      }
    }
    out.push({
      collapsed,
      name,
      items: run,
      keywords: kws.slice(0, 4).join(" / ") + (kws.length > 4 ? " …" : ""),
      allSuccess: run.every((t) => t.status === "success"),
      hasError: run.some((t) => t.status === "error"),
    });
    i = j;
  }
  return out;
});
</script>

<style scoped>
.tcg {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.tcg-group {
  border: 1px solid var(--border);
  border-radius: 6px;
  background: var(--bg-input);
  overflow: hidden;
}
.tcg-group-head {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 5px 8px;
  cursor: pointer;
  user-select: none;
  font-size: 12px;
}
.tcg-group-head:hover {
  background: rgba(0, 0, 0, 0.03);
}
.tcg-caret {
  font-size: 10px;
  color: var(--text-muted);
  width: 10px;
  flex-shrink: 0;
}
.tcg-group-icon {
  font-size: 11px;
  width: 14px;
  text-align: center;
  flex-shrink: 0;
  color: var(--success, #16a34a);
}
.tcg-group-title {
  font-weight: 600;
  color: var(--text-primary);
  font-family: var(--font-mono);
  flex-shrink: 0;
}
.tcg-group-keys {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--text-muted);
  font-family: var(--font-mono);
  font-size: 11px;
}
.tcg-group-body {
  border-top: 1px solid var(--border);
  padding: 6px;
  display: flex;
  flex-direction: column;
  gap: 6px;
  background: var(--bg-primary);
}
</style>
