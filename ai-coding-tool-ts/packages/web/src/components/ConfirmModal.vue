<template>
  <el-dialog
    :model-value="true"
    :before-close="onRequestClose"
    :show-close="false"
    width="400px"
    append-to-body
    class="cfm-dialog-el"
  >
    <div class="cfm-body">{{ message }}</div>
    <template #footer>
      <el-button @click="emit('cancel')">取消</el-button>
      <el-button type="primary" @click="emit('confirm')">确定</el-button>
    </template>
  </el-dialog>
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
 *
 * #54：外观从自绘 overlay 换成 element-plus el-dialog；
 * props/emits 契约不变，调用方（WorkspaceList 的 v-if 外控 + @confirm/@cancel）零改动。
 * 挂载即打开（:model-value="true"），关闭由父组件通过 v-if 卸载或 emit cancel 驱动。
 */
defineProps<{ message: string }>();
const emit = defineEmits<{ confirm: []; cancel: [] }>();

/** 遮罩点击 / ESC：通知父组件取消并关闭 */
function onRequestClose(done: () => void) {
  emit("cancel");
  done();
}
</script>

<style scoped>
.cfm-body {
  font-size: 14px;
  color: var(--text-primary);
  line-height: 1.6;
}
</style>
