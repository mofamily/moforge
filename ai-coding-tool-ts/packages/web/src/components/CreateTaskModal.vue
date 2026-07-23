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
        <div class="path-row">
          <el-input
            v-model="path"
            placeholder="选择或输入工作目录，例如 /workspace"
            @keyup.enter="handleConfirm"
          />
          <el-button @click="toggleBrowser">{{ showBrowser ? "收起" : "浏览" }}</el-button>
        </div>
        <div v-if="showBrowser" class="browser">
          <div v-if="browserLoading" class="browser-hint">加载中…</div>
          <template v-else>
            <div class="browser-nav">
              <el-button size="small" :disabled="!browserParent" @click="navigateTo(browserParent!)">..</el-button>
              <span class="browser-current">{{ browserCurrent }}</span>
            </div>
            <div class="browser-list">
              <div
                v-for="dir in browserDirs"
                :key="dir.path"
                class="browser-item"
                @click="selectDir(dir.path)"
              >
                {{ dir.name }}
              </div>
              <div v-if="browserDirs.length === 0 && browserError" class="browser-hint">{{ browserError }}</div>
            </div>
          </template>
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

const showBrowser = ref(false);
const browserLoading = ref(false);
const browserCurrent = ref("/workspace");
const browserParent = ref<string | null>(null);
const browserDirs = ref<{ name: string; path: string }[]>([]);
const browserError = ref("");

async function loadDirs(dirPath: string) {
  browserLoading.value = true;
  browserError.value = "";
  try {
    const res = await fetch(`/api/project/dirs?path=${encodeURIComponent(dirPath)}`);
    if (res.ok) {
      const data = await res.json();
      browserDirs.value = data.dirs;
      browserParent.value = data.parent;
      browserCurrent.value = data.current;
    } else {
      browserError.value = "无法访问该目录";
      browserDirs.value = [];
    }
  } catch {
    browserError.value = "请求失败";
    browserDirs.value = [];
  } finally {
    browserLoading.value = false;
  }
}

function toggleBrowser() {
  showBrowser.value = !showBrowser.value;
  if (showBrowser.value) loadDirs(path.value || "/workspace");
}

function navigateTo(dirPath: string) {
  path.value = dirPath;
  loadDirs(dirPath);
}

function selectDir(dirPath: string) {
  path.value = dirPath;
  loadDirs(dirPath);
}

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
  showBrowser.value = false;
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
.path-row {
  display: flex;
  gap: 8px;
}
.path-row .el-input {
  flex: 1;
}
.browser {
  margin-top: 8px;
  border: 1px solid var(--border);
  border-radius: var(--radius);
  max-height: 200px;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}
.browser-nav {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 10px;
  border-bottom: 1px solid var(--border);
  background: var(--bg-secondary);
}
.browser-current {
  font-size: 12px;
  color: var(--text-muted);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.browser-list {
  overflow-y: auto;
  flex: 1;
}
.browser-item {
  padding: 6px 10px;
  font-size: 13px;
  color: var(--text-primary);
  cursor: pointer;
}
.browser-item:hover {
  background: var(--bg-input);
}
.browser-hint {
  padding: 12px;
  font-size: 12px;
  color: var(--text-muted);
  text-align: center;
}
</style>
