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
          <el-button @click="toggleNewDir" title="在当前目录下新建子目录">+ 新建</el-button>
        </div>
        <!-- 问题11/§4.11.2：新建目录内联输入 -->
        <div v-if="showNewDir" class="newdir-row">
          <el-input v-model="newDirName" placeholder="目录名（字母数字下划线短横线）" size="small" @keyup.enter="createDir" />
          <el-button size="small" type="primary" @click="createDir">确定</el-button>
          <el-button size="small" @click="showNewDir = false">取消</el-button>
        </div>
        <div v-if="showBrowser" class="browser">
          <div v-if="browserLoading" class="browser-hint">加载中…</div>
          <template v-else>
            <div class="browser-nav">
              <el-button size="small" :disabled="!browserParent" @click="navigateTo(browserParent!)">..</el-button>
              <span class="browser-current">{{ browserCurrent }}</span>
              <el-button size="small" text @click="toggleFavorite" :title="isFavorite ? '取消收藏' : '收藏此目录'">
                {{ isFavorite ? '⭐' : '☆' }}
              </el-button>
            </div>
            <!-- 问题11/§4.11.4：收藏目录列表 -->
            <div v-if="favorites.length > 0" class="browser-favorites">
              <span
                v-for="fav in favorites"
                :key="fav"
                class="fav-item"
                @click="selectDir(fav)"
                :title="fav"
              >⭐ {{ shortName(fav) }}</span>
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
import { ref, computed, nextTick, watch } from "vue";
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

// 问题11/§4.11.2-4：新建目录 + 收藏
const showNewDir = ref(false);
const newDirName = ref("");
const favorites = ref<string[]>(JSON.parse(localStorage.getItem("ctm-favorites") || "[]"));

const isFavorite = computed(() => favorites.value.includes(browserCurrent.value));

function toggleNewDir() {
  showNewDir.value = !showNewDir.value;
  if (showNewDir.value) showBrowser.value = true;
}

async function createDir() {
  const dirName = newDirName.value.trim();
  if (!dirName || !/^[a-zA-Z0-9_-]+$/.test(dirName)) {
    ElMessage.warning("目录名仅允许字母、数字、下划线、短横线");
    return;
  }
  try {
    const res = await fetch("/api/project/mkdir", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ path: browserCurrent.value, name: dirName }),
    });
    if (res.ok) {
      const data = await res.json();
      ElMessage.success(`已创建目录：${dirName}`);
      newDirName.value = "";
      showNewDir.value = false;
      // 刷新目录列表
      await loadDirs(browserCurrent.value);
      // 自动选中新目录
      selectDir(data.path);
    } else {
      const err = await res.json().catch(() => ({}));
      ElMessage.error(err.error || "创建目录失败");
    }
  } catch {
    ElMessage.error("创建目录失败");
  }
}

function toggleFavorite() {
  const cur = browserCurrent.value;
  if (isFavorite.value) {
    favorites.value = favorites.value.filter((f) => f !== cur);
  } else {
    favorites.value = [cur, ...favorites.value].slice(0, 10);
  }
  localStorage.setItem("ctm-favorites", JSON.stringify(favorites.value));
}

function shortName(p: string): string {
  const parts = p.split("/");
  return parts[parts.length - 1] || p;
}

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
  height: 240px;          /* 问题11/§4.11.2：固定高度，不再 max-height */
  display: flex;
  flex-direction: column;
  overflow: hidden;
}
/* 问题11/§4.11.2：新建目录行 */
.newdir-row {
  display: flex;
  gap: 6px;
  margin-top: 6px;
  align-items: center;
}
.newdir-row .el-input {
  flex: 1;
}
/* 问题11/§4.11.4：收藏列表 */
.browser-favorites {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  padding: 4px 10px;
  border-bottom: 1px solid var(--border);
  background: var(--bg-secondary);
}
.fav-item {
  font-size: 11px;
  padding: 2px 8px;
  border-radius: 8px;
  background: var(--bg-input);
  color: var(--text-secondary);
  cursor: pointer;
  max-width: 120px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.fav-item:hover {
  background: var(--bg-hover, var(--bg-input));
  color: var(--text-primary);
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
