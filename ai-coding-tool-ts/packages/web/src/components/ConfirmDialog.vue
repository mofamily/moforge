<template>
  <el-dialog
    :model-value="visible"
    :before-close="onRequestClose"
    :show-close="false"
    width="420px"
    append-to-body
    class="confirm-dialog-el"
  >
    <template #header>
      <div class="confirm-header">
        <span class="confirm-icon" :class="`risk-${riskLevel}`">{{ riskIcon }}</span>
        <span class="confirm-title">操作确认</span>
      </div>
    </template>
    <div class="confirm-body">
      <div v-if="toolName" class="confirm-tool">
        <span class="confirm-label">工具:</span>
        <code class="confirm-code">{{ toolName }}</code>
      </div>
      <div class="confirm-message">{{ message }}</div>
      <div class="confirm-risk" :class="`risk-${riskLevel}`">
        风险等级: {{ riskLabel }}
      </div>
    </div>
    <template #footer>
      <el-button @click="onCancel">取消</el-button>
      <el-button type="primary" @click="emit('approve')">确认执行</el-button>
    </template>
  </el-dialog>
</template>

<script setup lang="ts">
/**
 * 危险工具确认对话框 — 当聊天 Store 存在 `pendingConfirmation` 时弹出，
 * 展示待确认工具名、提示信息与风险等级，由用户「确认执行」或「取消」。
 *
 * 本组件无 props（数据直接读取 chatStore.pendingConfirmation）。
 * emits：
 * - approve 用户确认执行。
 * - cancel 用户取消（点击遮罩、ESC 或取消按钮）。
 *
 * #54：外观从自绘 overlay/dialog 换成 element-plus el-dialog；
 * emits 契约不变，调用方（ChatPanelV3）零改动。approve 由父组件关闭
 * （pendingConfirmation 置空 → visible 变 false），before-close 仅在
 * 遮罩点击 / ESC 时触发，避免 approve 关闭流程误发 cancel。
 */
import { computed } from "vue";
import { useChatStore } from "../stores/chat";

const emit = defineEmits<{
  approve: [];
  cancel: [];
}>();

const chatStore = useChatStore();

const visible = computed(() => chatStore.pendingConfirmation !== null);
const message = computed(() => chatStore.pendingConfirmation?.message || "");
const toolName = computed(() => chatStore.pendingConfirmation?.toolName || "");
const riskLevel = computed(() => chatStore.pendingConfirmation?.riskLevel || "safe");

// 将风险等级映射为简短图标
const riskIcon = computed(() => {
  const icons: Record<string, string> = {
    safe: "i",
    moderate: "!",
    dangerous: "!!",
  };
  return icons[riskLevel.value] || "?";
});

// 将风险等级映射为中文标签
const riskLabel = computed(() => {
  const labels: Record<string, string> = {
    safe: "安全",
    moderate: "中等",
    dangerous: "危险",
  };
  return labels[riskLevel.value] || riskLevel.value;
});

/** 遮罩点击 / ESC：通知父组件取消并关闭 */
function onRequestClose(done: () => void) {
  emit("cancel");
  done();
}

/** 取消按钮 */
function onCancel() {
  emit("cancel");
}
</script>

<style scoped>
.confirm-header {
  display: flex;
  align-items: center;
  gap: 10px;
}

.confirm-icon {
  font-size: 14px;
  font-weight: 700;
  width: 26px;
  height: 26px;
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: 4px;
  flex-shrink: 0;
}

.confirm-icon.risk-safe { color: var(--success); background: rgba(74, 222, 128, 0.1); }
.confirm-icon.risk-moderate { color: #f59e0b; background: rgba(245, 158, 11, 0.1); }
.confirm-icon.risk-dangerous { color: var(--danger); background: rgba(239, 68, 68, 0.1); }

.confirm-title {
  font-size: 15px;
  font-weight: 600;
  color: var(--text-primary);
}

.confirm-body {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.confirm-tool {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 13px;
}

.confirm-label {
  color: var(--text-muted);
  flex-shrink: 0;
}

.confirm-code {
  font-family: var(--font-mono);
  font-size: 13px;
  color: var(--accent);
  background: var(--bg-input);
  padding: 2px 8px;
  border-radius: 3px;
}

.confirm-message {
  font-size: 13px;
  color: var(--text-secondary);
  line-height: 1.5;
  white-space: pre-wrap;
  word-break: break-word;
  max-height: 150px;
  overflow-y: auto;
}

.confirm-risk {
  font-size: 12px;
  padding: 6px 10px;
  border-radius: 4px;
}

.confirm-risk.risk-safe { color: var(--success); background: rgba(74, 222, 128, 0.08); }
.confirm-risk.risk-moderate { color: #f59e0b; background: rgba(245, 158, 11, 0.08); }
.confirm-risk.risk-dangerous { color: var(--danger); background: rgba(239, 68, 68, 0.08); }
</style>
