<template>
  <div class="directory-browser">
    <div class="path-row">
      <el-input
        :model-value="path"
        placeholder="选择或输入工作目录，例如 G:\\my-project"
        @update:model-value="(v: string) => emit('update:modelValue', v)"
        @keyup.enter="emit('confirm')"
      />
      <el-button @click="toggleBrowser">{{ showBrowser ? "收起" : "浏览" }}</el-button>
      <el-button @click="toggleNewDir" title="在当前目录下新建子目录">+ 新建</el-button>
    </div>

    <!-- 新建目录内联输入 -->
    <div v-if="showNewDir" class="newdir-row">
      <el-input v-model="newDirName" placeholder="目录名（字母数字下划线短横线）" size="small" @keyup.enter="createDir" />
      <el-button size="small" type="primary" @click="createDir">确定</el-button>
      <el-button size="small" @click="showNewDir = false">取消</el-button>
    </div>

    <!-- 目录浏览面板 -->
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
  </div>
</template>

<script setup lang="ts">
import { ref, computed, watch } from "vue";
import { ElMessage } from "element-plus";

/**
 * DirectoryBrowser —— 可复用的本地目录选择器。
 *
 * 功能：目录浏览（.. 返回、点击进入子目录）、收藏目录、新建目录，
 * 并将选中的目录路径通过 v-model 同步给父组件。
 *
 * 提取自 CreateTaskModal，供 WorkspacePicker / CreateTaskModal 复用，
 * 避免两套目录选择逻辑重复漂移。
 */
const props = defineProps<{
  modelValue: string;
}>();

const emit = defineEmits<{
  "update:modelValue": [value: string];
  confirm: [];
}>();

const path = computed({
  get: () => props.modelValue,
  set: (v) => emit("update:modelValue", v),
});

const showBrowser = ref(false);
const browserLoading = ref(false);
const browserCurrent = ref("/workspace");
const browserParent = ref<string | null>(null);
const browserDirs = ref<{ name: string; path: string }[]>([]);
const browserError = ref("");

const showNewDir = ref(false);
const newDirName = ref("");
const favorites = ref<string[]>(JSON.parse(localStorage.getItem("ctm-favorites") || "[]"));

const isFavorite = computed(() => favorites.value.includes(browserCurrent.value));

watch(
  () => props.modelValue,
  (v) => {
    if (showBrowser.value && v) {
      browserCurrent.value = v;
    }
  },
  { immediate: true }
);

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
      await loadDirs(browserCurrent.value);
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
  const parts = p.split(/[/\\]/);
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
</script>

<style scoped>
.directory-browser {
  display: flex;
  flex-direction: column;
  gap: 8px;
  /* 宽度约束：本组件在 el-form-item__content（Element Plus 默认 display:flex）内使用时，
     若不定宽会按内容最大宽度撑开，长路径会把「浏览 / + 新建」按钮挤出弹框（见 CreateTaskModal） */
  width: 100%;
  min-width: 0;
}
.path-row {
  display: flex;
  gap: 8px;
  min-width: 0;
}
.path-row .el-input {
  flex: 1 1 auto;
  /* 关键：flex 项默认 min-width:auto 不收缩，长内容会撑破容器；置 0 才允许收缩 */
  min-width: 0;
}
.newdir-row {
  display: flex;
  gap: 6px;
  align-items: center;
  min-width: 0;
}
.newdir-row .el-input {
  flex: 1 1 auto;
  min-width: 0;
}
.browser {
  border: 1px solid var(--border);
  border-radius: var(--radius);
  height: 240px;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  min-width: 0;
}
.browser-nav {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 10px;
  border-bottom: 1px solid var(--border);
  background: var(--bg-secondary);
  min-width: 0;
}
.browser-current {
  font-size: 12px;
  color: var(--text-muted);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  flex: 1;
  min-width: 0;
}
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
