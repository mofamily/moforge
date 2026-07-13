<template>
  <Teleport to="body">
    <div class="cfm-overlay" @click.self="emit('cancel')">
      <div class="cfm-dialog">
        <div class="cfm-body">{{ message }}</div>
        <div class="cfm-footer">
          <button class="cfm-btn cfm-btn-cancel" @click="emit('cancel')">取消</button>
          <button class="cfm-btn cfm-btn-confirm" @click="emit('confirm')">确定</button>
        </div>
      </div>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
/**
 * 通用确认弹窗 — 居中显示一段提示文案，提供「确定 / 取消」按钮。
 *
 * props：
 * - message: string 弹窗正文。
 * emits：
 * - confirm 用户点击确定。
 * - cancel 用户点击取消或遮罩。
 */
defineProps<{ message: string }>();
const emit = defineEmits<{ confirm: []; cancel: [] }>();
</script>

<style scoped>
.cfm-overlay {
  position: fixed;
  inset: 0;
  background: rgba(0, 0, 0, 0.6);
  display: flex;
  align-items: center;
  justify-content: center;
  z-index: 10001;
}

.cfm-dialog {
  background: var(--bg-primary);
  border: 1px solid var(--border);
  border-radius: 8px;
  width: 400px;
  box-shadow: 0 8px 32px rgba(0, 0, 0, 0.4);
}

.cfm-body {
  padding: 24px 24px 16px;
  font-size: 14px;
  color: var(--text-primary);
  line-height: 1.6;
}

.cfm-footer {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  padding: 12px 24px 16px;
}

.cfm-btn {
  padding: 7px 20px;
  border-radius: 4px;
  font-size: 13px;
  cursor: pointer;
  border: 1px solid var(--border);
}

.cfm-btn-cancel {
  background: var(--bg-input);
  color: var(--text-primary);
}

.cfm-btn-cancel:hover {
  background: var(--bg-secondary);
}

.cfm-btn-confirm {
  background: var(--accent);
  color: #fff;
  border-color: var(--accent);
}

.cfm-btn-confirm:hover {
  opacity: .9;
}
</style>
