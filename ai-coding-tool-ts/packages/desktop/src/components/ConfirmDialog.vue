<template>
  <Teleport to="body">
    <div v-if="visible" class="confirm-overlay" @click.self="$emit('cancel')">
      <div class="confirm-dialog">
        <div class="confirm-header">
          <span class="confirm-icon" :class="`risk-${riskLevel}`">{{ riskIcon }}</span>
          <span class="confirm-title">操作确认</span>
        </div>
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
        <div class="confirm-actions">
          <button class="btn-cancel" @click="$emit('cancel')">取消</button>
          <button class="btn-approve" @click="$emit('approve')">确认执行</button>
        </div>
      </div>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
/**
 * ConfirmDialog — 工具调用风险确认弹窗。
 *
 * 组件职责：当 chat store 存在 pendingConfirmation 时弹出，向用户展示即将执行的工具名、
 * 说明文案与风险等级（安全 / 中等 / 危险），由用户选择「确认执行」或「取消」。
 * 通过 Teleport 挂载到 body，避免被父级 overflow 裁剪。
 *
 * 关键 emits:
 *  - approve  用户确认执行
 *  - cancel   用户取消
 */
import { computed } from "vue";
import { useChatStore } from "../stores/chat";

defineEmits<{
  approve: [];
  cancel: [];
}>();

const chatStore = useChatStore();

const visible = computed(() => chatStore.pendingConfirmation !== null);
const message = computed(() => chatStore.pendingConfirmation?.message || "");
const toolName = computed(() => chatStore.pendingConfirmation?.toolName || "");
const riskLevel = computed(() => chatStore.pendingConfirmation?.riskLevel || "safe");

const riskIcon = computed(() => {
  const icons: Record<string, string> = {
    safe: "i",
    moderate: "!",
    dangerous: "!!",
  };
  return icons[riskLevel.value] || "?";
});

const riskLabel = computed(() => {
  const labels: Record<string, string> = {
    safe: "安全",
    moderate: "中等",
    dangerous: "危险",
  };
  return labels[riskLevel.value] || riskLevel.value;
});
</script>

<style scoped>
.confirm-overlay {
  position: fixed;
  inset: 0;
  z-index: 1000;
  display: flex;
  align-items: center;
  justify-content: center;
  background: rgba(0, 0, 0, 0.5);
  backdrop-filter: blur(2px);
}

.confirm-dialog {
  background: var(--bg-primary);
  border: 1px solid var(--border);
  border-radius: var(--radius);
  width: 420px;
  max-width: 90vw;
  box-shadow: 0 8px 32px rgba(0, 0, 0, 0.3);
  overflow: hidden;
}

.confirm-header {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 14px 18px;
  border-bottom: 1px solid var(--border);
  background: var(--bg-secondary);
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
  padding: 16px 18px;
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

.confirm-actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  padding: 12px 18px;
  border-top: 1px solid var(--border);
  background: var(--bg-secondary);
}

.btn-cancel,
.btn-approve {
  padding: 8px 16px;
  border-radius: var(--radius);
  font-size: 13px;
  font-weight: 500;
  cursor: pointer;
  border: 1px solid transparent;
  transition: background var(--transition), border-color var(--transition);
}

.btn-cancel {
  background: var(--bg-input);
  color: var(--text-secondary);
  border-color: var(--border);
}

.btn-cancel:hover {
  background: var(--border);
}

.btn-approve {
  background: var(--accent);
  color: var(--bg-tertiary);
}

.btn-approve:hover {
  background: var(--accent-hover);
}
</style>
