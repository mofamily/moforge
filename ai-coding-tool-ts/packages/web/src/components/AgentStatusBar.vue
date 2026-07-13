<template>
  <div v-if="isRunning" class="agent-status-bar" :class="`status-${activeToolStatus}`">
    <div class="asb-left">
      <span class="asb-spinner" :class="spinnerClass"></span>
      <span v-if="activeToolStatus === 'awaiting_approval'" class="asb-text">
        等待确认：{{ activeToolName || '工具操作' }}
      </span>
      <span v-else class="asb-text">
        任务正在执行{{ elapsedText }}
      </span>
    </div>
    <div class="asb-right">
      <button class="asb-cancel-btn" @click="$emit('cancel')">取消</button>
    </div>
  </div>
</template>

<script setup lang="ts">
/**
 * Agent 状态条 — 任务运行中时显示在聊天区顶部，展示执行/等待确认状态、
 * 当前工具名、累计耗时，并提供「取消」按钮。
 *
 * props：
 * - isRunning: boolean 是否正在运行。
 * - elapsed: number 已运行时长（秒）。
 * - activeToolName: string 当前工具名。
 * - activeToolStatus: string 工具状态（running / awaiting_approval）。
 * emits：
 * - cancel 用户点击取消时触发。
 */
import { computed } from "vue";

const props = defineProps<{
  isRunning: boolean;
  elapsed: number;
  activeToolName: string;
  activeToolStatus: string;
}>();

defineEmits<{ cancel: [] }>();

// 等待确认时用警示色脉冲动画，否则用旋转动画区分状态
const spinnerClass = computed(() => {
  if (props.activeToolStatus === "awaiting_approval") return "spinner-warn";
  return "spinner-active";
});

const elapsedText = computed(() => {
  if (props.elapsed <= 0) return "";
  const s = props.elapsed.toFixed(1);
  return `，耗时 ${s} 秒`;
});
</script>

<style scoped>
.agent-status-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 8px 14px;
  margin: 0 12px 8px;
  border-radius: var(--radius);
  border: 1px solid var(--border);
  background: var(--bg-input);
  font-size: 13px;
  animation: fadeIn 0.25s ease;
}

.agent-status-bar.status-awaiting_approval {
  border-color: var(--warning);
  background: rgba(249, 226, 175, 0.08);
}

.asb-left {
  display: flex;
  align-items: center;
  gap: 10px;
}

.asb-spinner {
  width: 16px;
  height: 16px;
  border: 2px solid transparent;
  border-radius: 50%;
  flex-shrink: 0;
}

.spinner-active {
  border-top-color: #f59e0b;
  border-right-color: #f59e0b;
  animation: spin 0.8s linear infinite;
}

.spinner-warn {
  border-color: var(--warning);
  animation: pulse 1.2s ease-in-out infinite;
}

.asb-text {
  color: var(--text-secondary);
}

.asb-right {
  display: flex;
  align-items: center;
}

.asb-cancel-btn {
  padding: 4px 14px;
  border: none;
  border-radius: 14px;
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
  background: rgba(243, 139, 168, 0.15);
  color: var(--danger);
  transition: background var(--transition);
}

.asb-cancel-btn:hover {
  background: rgba(243, 139, 168, 0.3);
}

@keyframes spin {
  to { transform: rotate(360deg); }
}

@keyframes pulse {
  0%, 100% { opacity: 1; }
  50% { opacity: 0.5; }
}

@keyframes fadeIn {
  from { opacity: 0; transform: translateY(-4px); }
  to { opacity: 1; transform: translateY(0); }
}
</style>
