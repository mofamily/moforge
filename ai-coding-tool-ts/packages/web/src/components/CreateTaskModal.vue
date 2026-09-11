<template>
  <el-dialog
    :model-value="visible"
    title="新建任务"
    width="520px"
    align-center
    @update:model-value="(v: boolean) => !v && closeAndReset()"
  >
    <el-form label-position="top">
      <el-form-item label="任务名称">
        <el-input
          ref="nameInput"
          v-model="name"
          placeholder="例如：重构登录模块"
          @keyup.enter="handleConfirm"
        />
      </el-form-item>

      <el-form-item label="备注（可选）">
        <el-input
          v-model="description"
          type="textarea"
          :rows="3"
          placeholder="补充任务背景、目标或约束"
        />
      </el-form-item>

      <el-form-item label="工作目录" required>
        <DirectoryBrowser v-model="path" @confirm="handleConfirm" />
        <!-- 两层目录模型提示（§2.5）：选的是项目工作根（层1）；任务子目录（层2）自动生成 -->
        <div v-if="path.trim()" class="isolation-tip">
          将在 <code>{{ path.replace(/[\\/]+$/, "") }}/task-&lt;时间&gt;-&lt;任务名&gt;/</code> 创建任务隔离目录；
          该目录绑定的 agent 会跨任务持续学习你的偏好。
        </div>
      </el-form-item>
    </el-form>

    <template #footer>
      <el-button @click="closeAndReset()">取消</el-button>
      <el-button type="primary" :disabled="!name.trim() || !path.trim()" @click="handleConfirm">创建</el-button>
    </template>
  </el-dialog>
</template>

<script setup lang="ts">
import { ref, nextTick, watch } from "vue";
import { ElMessage } from "element-plus";
import DirectoryBrowser from "./DirectoryBrowser.vue";
import { createTaskWithSession, type CreateTaskResult } from "../composables/useTaskCreation";
import { useProjectStore } from "../stores/project";

const projectStore = useProjectStore();

/**
 * CreateTaskModal —— V3 新建任务弹窗（FR 任务创建 / D13 目录选择）。
 * 输入任务名称、可选备注与工作目录（内置目录浏览器，复用 /api/project/dirs），
 * 确认后通过 createTaskWithSession 原子化创建「任务 + 会话」组合。
 *
 * props：visible（是否显示）。
 * emits：close（关闭）、created（携带任务与会话 id 组合）。
 */
const props = defineProps<{ visible: boolean }>();
const emit = defineEmits<{
  close: [];
  created: [result: CreateTaskResult];
}>();

const name = ref("");
const description = ref("");
const path = ref("");
const nameInput = ref();

async function handleConfirm() {
  const n = name.value.trim();
  if (!n) return;
  try {
    const result = await createTaskWithSession({
      name: n,
      description: description.value.trim(),
      projectPath: path.value.trim() || projectStore.rootPath || "/workspace",
    });
    emit("created", result);
    ElMessage.success("任务已创建");
    closeAndReset();
  } catch {
    ElMessage.error("创建失败，请检查后端连接");
  }
}

function reset() {
  name.value = "";
  description.value = "";
  path.value = "";
}

/**
 * 关闭并重置（M1，§18.6.6）：统一 X / ESC / 取消 / 创建成功四个出口，
 * 先 reset() 清空草稿，再通知父组件关闭，避免「填一半取消 → 重开仍残留」的串状态。
 */
function closeAndReset() {
  reset();
  emit("close");
}

// 弹窗每次可见时预填当前工作目录并聚焦任务名称输入框
watch(
  () => props.visible,
  async (v) => {
    if (v) {
      // 预填为当前已选工作目录，避免留空导致后端生成 /tmp 临时工作区
      if (!path.value.trim()) {
        path.value = projectStore.rootPath || "/workspace";
      }
      await nextTick();
      nameInput.value?.focus();
    }
  }
);
</script>

<style scoped>
/* 两层目录模型提示（§2.5）：告知任务隔离子目录与 agent 持续学习 */
.isolation-tip {
  margin-top: 6px;
  font-size: 12px;
  line-height: 1.6;
  color: var(--text-muted, #909399);
}
.isolation-tip code {
  font-family: var(--font-mono, monospace);
  font-size: 11px;
  word-break: break-all;
}
</style>
