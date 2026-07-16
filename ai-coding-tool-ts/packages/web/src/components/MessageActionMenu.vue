<template>
  <el-dropdown trigger="click" @command="onCommand">
    <el-button text size="small" :icon="More" class="msg-action-trigger" title="更多操作" />
    <template #dropdown>
      <el-dropdown-menu>
        <el-dropdown-item :icon="Refresh" command="regenerate">重新生成</el-dropdown-item>
        <el-dropdown-item :icon="CopyDocument" command="copy">复制内容</el-dropdown-item>
      </el-dropdown-menu>
    </template>
  </el-dropdown>
</template>

<script setup lang="ts">
import { ElMessage } from "element-plus";
import { More, Refresh, CopyDocument } from "@element-plus/icons-vue";
import type { ChatMessage } from "../stores/chat";

/**
 * MessageActionMenu —— V3 助手消息操作菜单（FR 消息操作 / D5 重新生成）。
 * 提供「重新生成」（调用 useAgent.regenerate 以最近一次用户消息重发）与
 * 「复制内容」（写入剪贴板）两项操作。
 *
 * props：msg 目标消息。
 * emits：regenerate（请求重新生成）、copy（已复制成功）。
 */
const props = defineProps<{ msg: ChatMessage }>();
const emit = defineEmits<{
  regenerate: [];
  copy: [];
}>();

async function onCommand(command: string) {
  if (command === "regenerate") {
    emit("regenerate");
  } else if (command === "copy") {
    try {
      await navigator.clipboard.writeText(props.msg.content || "");
      ElMessage.success("已复制");
      emit("copy");
    } catch {
      ElMessage.error("复制失败");
    }
  }
}
</script>

<style scoped>
.msg-action-trigger {
  color: var(--text-muted);
}
</style>
