<template>
  <div class="diff-viewer" v-if="hasDiff">
    <div class="dv-header">
      <span class="dv-title">代码变更</span>
      <button class="dv-close" @click="$emit('close')">X</button>
    </div>
    <div class="dv-content">
      <div
        v-for="(line, idx) in diffLines"
        :key="idx"
        class="dv-line"
        :class="lineClass(line)"
      >
        <span class="dv-line-num">{{ idx + 1 }}</span>
        <span class="dv-line-content">{{ line }}</span>
      </div>
    </div>
  </div>
  <div v-else class="diff-empty">
    <p>暂无可显示的差异</p>
  </div>
</template>

<script setup lang="ts">
/**
 * DiffViewer — 代码变更差异查看器。
 *
 * 组件职责：以只读方式逐行渲染 unified diff 文本，按前缀着色
 * （+ 新增 / - 删除 / @@ 区块头），供用户在工具执行前后查看文件改动。
 *
 * 关键 props:
 *  - diffContent?: string  差异文本，为空时展示「暂无可显示的差异」
 * 关键 emits:
 *  - close  用户点击关闭按钮
 */
import { computed } from "vue";

const props = defineProps<{
  diffContent?: string;
}>();

defineEmits<{ close: [] }>();

const hasDiff = computed(() => !!props.diffContent);

const diffLines = computed(() => {
  if (!props.diffContent) return [];
  return props.diffContent.split("\n");
});

function lineClass(line: string): string {
  if (line.startsWith("+")) return "line-added";
  if (line.startsWith("-")) return "line-removed";
  if (line.startsWith("@@")) return "line-hunk";
  return "";
}
</script>

<style scoped>
.diff-viewer {
  height: 100%;
  display: flex;
  flex-direction: column;
  background: var(--bg-secondary);
}

.dv-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 10px 16px;
  border-bottom: 1px solid var(--border);
}

.dv-title {
  font-size: 13px;
  font-weight: 600;
  color: var(--text-secondary);
}

.dv-close {
  background: none;
  border: 1px solid var(--border);
  color: var(--text-muted);
  width: 24px;
  height: 24px;
  border-radius: 4px;
  cursor: pointer;
  font-size: 12px;
}

.dv-content {
  flex: 1;
  overflow: auto;
  font-family: var(--font-mono);
  font-size: 12px;
  line-height: 1.6;
}

.dv-line {
  display: flex;
  padding: 0 8px;
}

.dv-line-num {
  width: 50px;
  text-align: right;
  padding-right: 12px;
  color: var(--text-muted);
  flex-shrink: 0;
}

.dv-line-content {
  flex: 1;
  white-space: pre-wrap;
  word-break: break-all;
}

.line-added {
  background: rgba(166, 227, 161, 0.1);
  color: var(--success);
}

.line-removed {
  background: rgba(243, 139, 168, 0.1);
  color: var(--danger);
}

.line-hunk {
  color: var(--accent);
  font-weight: 600;
}

.diff-empty {
  display: flex;
  align-items: center;
  justify-content: center;
  height: 100%;
  color: var(--text-muted);
  font-size: 14px;
}
</style>
