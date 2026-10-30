<script setup lang="ts">
/**
 * Inline Diff 逐条 accept/reject（§6.10）。
 * 零依赖：前端解析后端下发的 unified diff 文本，逐行渲染并允许 ✓接受 / ✗拒绝，
 * 「应用到文件」时把接受状态回传后端重建新内容写盘（applyAcceptedLines）。
 */
import { ref, computed, watch } from "vue";
import { ElMessage } from "element-plus";

const props = defineProps<{
  path: string;
  operation: "create" | "modify" | "delete";
  oldContent: string;
  newContent: string;
  diff: string;
  additions?: number;
  deletions?: number;
  sessionId: string;
}>();

const emit = defineEmits<{ applied: [void]; cancelled: [void] }>();

interface DiffRow {
  type: "context" | "add" | "del";
  text: string;
  /** 该行的「接受」状态（add=是否纳入新内容，del=是否保留旧内容即不删）；context 恒 true 且不可改 */
  accepted: boolean;
  locked: boolean;
}

const rows = ref<DiffRow[]>([]);
const applying = ref(false);
const applied = ref(false);

function parseDiff(diffText: string): DiffRow[] {
  const out: DiffRow[] = [];
  for (const raw of diffText.split("\n")) {
    if (raw.startsWith("--- ") || raw.startsWith("+++ ") || raw.startsWith("@@")) continue;
    if (raw.startsWith("+")) out.push({ type: "add", text: raw.slice(1), accepted: true, locked: false });
    else if (raw.startsWith("-")) out.push({ type: "del", text: raw.slice(1), accepted: true, locked: false });
    else if (raw.startsWith(" ")) out.push({ type: "context", text: raw.slice(1), accepted: true, locked: true });
    else if (raw === "") out.push({ type: "context", text: "", accepted: true, locked: true });
  }
  return out;
}

watch(() => props.diff, (d) => { rows.value = parseDiff(d || ""); applied.value = false; }, { immediate: true });

const acceptedCount = computed(() => rows.value.filter((r) => r.accepted).length);
const changeCount = computed(() => rows.value.filter((r) => !r.locked).length);

function toggle(r: DiffRow) {
  if (r.locked) return;
  r.accepted = !r.accepted;
}

async function apply() {
  applying.value = true;
  try {
    const accepted = rows.value.map((r) => r.accepted);
    const res = await fetch("/api/chat/apply-diff", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        sessionId: props.sessionId,
        path: props.path,
        oldContent: props.oldContent,
        newContent: props.newContent,
        accepted,
      }),
    });
    if (res.ok) {
      applied.value = true;
      emit("applied");
    } else {
      const e = await res.json().catch(() => ({}));
      ElMessage.error("应用失败：" + (e.error || res.status));
    }
  } catch (e: any) {
    ElMessage.error("应用失败：" + (e?.message || e));
  } finally {
    applying.value = false;
  }
}
</script>

<template>
  <div class="diff-view">
    <div class="diff-head">
      <span class="diff-file">{{ path }}</span>
      <span class="diff-op" :class="`op-${operation}`">
        {{ operation === "create" ? "新建" : operation === "delete" ? "删除" : "修改" }}
      </span>
      <span class="diff-stat">+{{ additions || 0 }} -{{ deletions || 0 }}</span>
    </div>
    <div class="diff-body">
      <div
        v-for="(r, i) in rows"
        :key="i"
        class="diff-row"
        :class="[`dl-${r.type}`, r.accepted ? 'acc' : 'rej']"
        @click="toggle(r)"
      >
        <span class="diff-check" v-if="!r.locked">{{ r.accepted ? "✓" : "✗" }}</span>
        <span class="diff-sign">{{ r.type === "add" ? "+" : r.type === "del" ? "-" : " " }}</span>
        <span class="diff-text">{{ r.text || " " }}</span>
      </div>
    </div>
    <div class="diff-foot">
      <span class="diff-progress">已接受 {{ acceptedCount }}/{{ changeCount }} 处变更</span>
      <div class="diff-actions">
        <button class="btn ghost" @click="emit('cancelled')">关闭</button>
        <button class="btn primary" :disabled="applying || applied" @click="apply">
          {{ applied ? "已应用" : "应用到文件" }}
        </button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.diff-view {
  border: 1px solid var(--border, #2a2a2a);
  border-radius: 8px;
  overflow: hidden;
  background: var(--bg-input, #161616);
  font-size: 12px;
}
.diff-head {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 10px;
  background: rgba(255, 255, 255, 0.04);
  border-bottom: 1px solid var(--border, #2a2a2a);
}
.diff-file { font-family: var(--font-mono, monospace); color: var(--text-primary); font-weight: 600; }
.diff-op { padding: 1px 6px; border-radius: 4px; font-size: 11px; }
.op-create { background: rgba(22, 163, 74, 0.2); color: var(--success, #16a34a); }
.op-modify { background: rgba(59, 130, 246, 0.2); color: var(--accent, #3b82f6); }
.op-delete { background: rgba(220, 38, 38, 0.2); color: var(--danger, #dc2626); }
.diff-stat { color: var(--text-muted); font-family: var(--font-mono, monospace); }
.diff-body { max-height: 280px; overflow: auto; }
.diff-row {
  display: flex;
  gap: 6px;
  padding: 1px 8px;
  font-family: var(--font-mono, monospace);
  white-space: pre-wrap;
  word-break: break-all;
  cursor: pointer;
}
.diff-row.dl-add { background: rgba(22, 163, 74, 0.1); }
.diff-row.dl-del { background: rgba(220, 38, 38, 0.1); }
.diff-row.rej { opacity: 0.4; text-decoration: line-through; }
.diff-check { width: 12px; text-align: center; color: var(--success, #16a34a); }
.diff-sign { width: 8px; color: var(--text-muted); }
.diff-text { flex: 1; }
.diff-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 6px 10px;
  border-top: 1px solid var(--border, #2a2a2a);
  background: rgba(255, 255, 255, 0.02);
}
.diff-progress { color: var(--text-muted); font-size: 11px; }
.diff-actions { display: flex; gap: 6px; }
.btn {
  border: 1px solid var(--border, #2a2a2a);
  background: transparent;
  color: var(--text-primary);
  border-radius: 6px;
  padding: 4px 10px;
  cursor: pointer;
  font-size: 12px;
}
.btn.primary { background: var(--accent, #3b82f6); border-color: var(--accent, #3b82f6); color: #fff; }
.btn.ghost:hover { background: rgba(255, 255, 255, 0.06); }
.btn:disabled { opacity: 0.5; cursor: default; }
</style>
