<template>
  <div class="msg-actions-inline" :class="{ 'is-user': msg.role === 'user' }">
    <button
      v-if="showRegenerate"
      type="button"
      class="msg-action-btn"
      title="重新生成"
      @click="emit('regenerate')"
    >
      <el-icon><Refresh /></el-icon>
      <span>重新生成</span>
    </button>
    <button
      type="button"
      class="msg-action-btn"
      title="复制内容"
      @click="onCopy"
    >
      <el-icon><CopyDocument /></el-icon>
      <span>复制内容</span>
    </button>
    <button
      v-if="showFlowToggle"
      type="button"
      class="msg-action-btn"
      :title="flowCollapsed ? '展开 Agent 执行过程' : '收起 Agent 执行过程'"
      @click="emit('toggleFlow')"
    >
      <el-icon><ArrowUp v-if="flowCollapsed" /><ArrowDown v-else /></el-icon>
      <span>{{ flowCollapsed ? '展开' : '收起' }}</span>
    </button>
    <button
      v-if="showFold"
      type="button"
      class="msg-action-btn"
      :title="folded ? '展开问题' : '折叠问题'"
      @click="emit('toggleFold')"
    >
      <el-icon><ArrowDown v-if="!folded" /><ArrowUp v-else /></el-icon>
      <span>{{ folded ? '展开问题' : '折叠问题' }}</span>
    </button>
  </div>
</template>

<script setup lang="ts">
import { ElMessage } from "element-plus";
import { Refresh, CopyDocument, ArrowDown, ArrowUp } from "@element-plus/icons-vue";
import type { ChatMessage } from "../types/chat";

/**
 * MessageActionMenu —— V3 消息操作条（FR 消息操作 / D5 重新生成）。
 * 由旧的「…」下拉菜单改为常驻可见的内联操作条，满足「不要藏在 … 里」的要求。
 * 提供「重新生成」（调用 useAgent.regenerate 以该条消息重发）与
 * 「复制内容」（写入剪贴板）两项操作；助手消息通过 showRegenerate=false 仅保留复制。
 *
 * props：
 * - msg：目标消息（复制其 content；用户消息=提问，助手消息=回答）。
 * - showRegenerate：是否显示「重新生成」（默认 true；助手消息传 false）。
 * emits：regenerate（请求重新生成）、copy（已复制成功）。
 */
const props = withDefaults(
  defineProps<{
    msg: ChatMessage;
    showRegenerate?: boolean;
    showFold?: boolean;
    folded?: boolean;
    /** #154·UX：是否显示「展开/收起 Agent 执行过程」按钮（助手消息执行流操作条用，与头部开关同状态） */
    showFlowToggle?: boolean;
    /** 执行流当前是否折叠（true 显示「展开」） */
    flowCollapsed?: boolean;
  }>(),
  { showRegenerate: true, showFold: false, folded: false, showFlowToggle: false, flowCollapsed: false }
);
const emit = defineEmits<{
  regenerate: [];
  copy: [];
  toggleFold: [];
  toggleFlow: [];
}>();

async function onCopy() {
  try {
    await navigator.clipboard.writeText(props.msg.content || "");
    ElMessage.success("已复制");
    emit("copy");
  } catch {
    ElMessage.error("复制失败");
  }
}
</script>

<style scoped>
.msg-actions-inline {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 6px;
}
/* 用户消息右对齐（气泡靠右），操作条跟随靠右 */
.msg-actions-inline.is-user {
  justify-content: flex-end;
}
.msg-action-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 3px 10px;
  font-size: 12px;
  line-height: 1.6;
  color: var(--text-muted);
  background: var(--bg-input);
  border: 1px solid var(--border);
  border-radius: 8px;
  cursor: pointer;
  transition: all 0.15s ease;
  font-family: inherit;
}
.msg-action-btn:hover {
  color: var(--accent);
  border-color: var(--accent);
  background: rgba(var(--accent-rgb), 0.06);
}
.msg-action-btn .el-icon {
  font-size: 13px;
}
</style>
