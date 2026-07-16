<template>
  <el-dialog
    :model-value="visible"
    title="导出对话记录"
    width="420px"
    @update:model-value="(v: boolean) => !v && emit('close')"
    @closed="emit('close')"
  >
    <el-form label-position="top">
      <el-form-item label="导出格式">
        <el-radio-group v-model="format">
          <el-radio-button value="markdown">Markdown</el-radio-button>
          <el-radio-button value="txt">纯文本</el-radio-button>
        </el-radio-group>
      </el-form-item>
      <el-form-item label="导出范围">
        <el-radio-group v-model="scope">
          <el-radio-button value="session">整个会话</el-radio-button>
          <el-radio-button value="assistant">仅助手回复</el-radio-button>
        </el-radio-group>
      </el-form-item>
    </el-form>
    <p class="export-hint">共 {{ messages.length }} 条消息</p>
    <template #footer>
      <el-button @click="emit('close')">取消</el-button>
      <el-button type="primary" @click="handleExport">下载</el-button>
    </template>
  </el-dialog>
</template>

<script setup lang="ts">
import { ref } from "vue";
import { ElMessage } from "element-plus";
import type { ChatMessage } from "../stores/chat";

/**
 * ExportDialog —— V3 对话导出弹窗（FR 导出）。
 * 支持 Markdown / 纯文本两种格式，以及「整个会话 / 仅助手回复」两种范围，
 * 将当前消息列表组装为文件并触发浏览器下载。
 *
 * props：visible（是否显示）、messages（待导出消息列表）。
 * emits：close（关闭）。
 */
const props = defineProps<{
  visible: boolean;
  messages: ChatMessage[];
}>();

const emit = defineEmits<{ close: [] }>();

const format = ref<"markdown" | "txt">("markdown");
const scope = ref<"session" | "assistant">("session");

const ROLE_LABEL: Record<ChatMessage["role"], string> = {
  user: "用户",
  assistant: "助手",
  system: "系统",
  tool: "工具",
};

function buildContent(): string {
  const msgs = scope.value === "assistant"
    ? props.messages.filter((m) => m.role === "assistant")
    : props.messages;

  if (format.value === "txt") {
    return msgs
      .map((m) => `[${ROLE_LABEL[m.role]}] ${m.content}`)
      .join("\n\n");
  }
  // Markdown
  return msgs
    .map((m) => `### ${ROLE_LABEL[m.role]}\n\n${m.content}`)
    .join("\n\n");
}

function handleExport() {
  const content = buildContent();
  if (!content.trim()) {
    ElMessage.warning("没有可导出的内容");
    return;
  }
  const mime = format.value === "markdown" ? "text/markdown" : "text/plain";
  const ext = format.value === "markdown" ? "md" : "txt";
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `conversation-${Date.now()}.${ext}`;
  a.click();
  URL.revokeObjectURL(url);
  ElMessage.success("已导出");
  emit("close");
}
</script>

<style scoped>
.export-hint {
  font-size: 12px;
  color: var(--text-muted);
  margin: 4px 0 0;
}
</style>
