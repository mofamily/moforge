<template>
  <div class="change-record">
    <!-- #253（扫描 P2）：查询失败必须显式告知，不能伪装成「无变更/无提交」 -->
    <div v-if="loadError" class="cr-error">加载失败：{{ loadError }}</div>
    <!-- 未提交变更 -->
    <div class="cr-section">
      <div class="cr-section-head" @click="toggleUncommitted">
        <span class="cr-caret" :class="{ collapsed: !uncommittedOpen }">›</span>
        <span class="cr-title">未提交变更</span>
        <span class="cr-badge notrepo" v-if="!isRepo">非 Git 仓库</span>
        <span class="cr-badge" v-else-if="uncommittedFiles.length">{{ uncommittedFiles.length }}</span>
        <span class="cr-badge clean" v-else>干净</span>
      </div>
      <div class="cr-section-body" v-show="uncommittedOpen">
        <div v-if="!isRepo" class="cr-hint">当前目录不是 Git 仓库</div>
        <div v-else-if="uncommittedFiles.length === 0" class="cr-hint">工作区无未提交改动</div>
        <!-- master-detail：未选中文件 → 文件列表；选中 → 单文件 diff 详情 -->
        <FileDiffPanel
          v-else-if="uncommittedSelected"
          :file="uncommittedSelected"
          :diff="uncommittedDiff"
          :loading="uncommittedDiffLoading"
          @back="uncommittedSelected = null"
        />
        <FileChangeList v-else :files="uncommittedFiles" @select="onSelectUncommitted" />
      </div>
    </div>

    <!-- 提交历史 -->
    <div class="cr-section cr-commits">
      <div class="cr-section-head" @click="commitsOpen = !commitsOpen">
        <span class="cr-caret" :class="{ collapsed: !commitsOpen }">›</span>
        <span class="cr-title">提交历史</span>
        <span class="cr-badge" v-if="commits.length">{{ commits.length }}</span>
      </div>
      <div class="cr-section-body cr-commits-body" v-show="commitsOpen">
        <div v-if="!isRepo" class="cr-hint">—</div>
        <div v-else-if="commits.length === 0" class="cr-hint">暂无提交记录</div>
        <template v-else>
          <div v-for="c in commits" :key="c.hash" class="cr-commit">
            <div class="cr-commit-head" @click="onToggleCommit(c.hash)">
              <span class="cr-caret small" :class="{ collapsed: activeCommit !== c.hash }">›</span>
              <div class="cr-commit-meta">
                <div class="cr-commit-msg" :title="c.message">{{ c.message }}</div>
                <div class="cr-commit-sub">{{ c.author }} · {{ c.date }}<span v-if="c.shortstat"> · {{ c.shortstat }}</span></div>
              </div>
            </div>
            <!-- 某提交展开后：先文件列表，点文件 → 单文件 diff 详情 -->
            <div class="cr-commit-files" v-if="activeCommit === c.hash">
              <div v-if="commitFilesLoading" class="cr-hint">加载中…</div>
              <FileDiffPanel
                v-else-if="commitSelected"
                :file="commitSelected"
                :diff="commitDiff"
                :loading="commitDiffLoading"
                @back="commitSelected = null"
              />
              <FileChangeList v-else :files="commitFiles" @select="onSelectCommitFile" />
            </div>
          </div>
        </template>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, onMounted, watch } from "vue";
import { useProjectStore } from "../stores/project";
import type { FileChangeLite } from "../types/project";
import FileChangeList from "./FileChangeList.vue";
import FileDiffPanel from "./FileDiffPanel.vue";

/**
 * ChangeRecord —— 右列「变更记录」面板（master-detail 重设计）。
 * - 后端 /git/changes 返回结构化文件数组（uncommittedFiles），先渲染可滚动「文件列表」；
 * - 点击某文件 → 经 /git/file-diff 懒加载该文件单文件 diff，进入「详情」视图；
 * - 提交历史同理：展开提交 → 拉取该提交文件列表 → 点击文件懒加载 diff。
 * 数据来源为 projectStore.rootPath 对应的 Git 仓库；非仓库时给出友好提示。
 */

interface GitCommit { hash: string; author: string; date: string; message: string; shortstat: string; }

const projectStore = useProjectStore();

const isRepo = ref(false);
const commits = ref<GitCommit[]>([]);
const uncommittedFiles = ref<FileChangeLite[]>([]);

const uncommittedOpen = ref(true);
const commitsOpen = ref(false);

// 未提交变更：选中文件 + 懒加载 diff
const uncommittedSelected = ref<string | null>(null);
const uncommittedDiff = ref<string | null>(null);
const uncommittedDiffLoading = ref(false);

// 提交历史：当前展开的提交 + 文件列表 + 选中文件 + 懒加载 diff
const activeCommit = ref<string | null>(null);
const commitFiles = ref<FileChangeLite[]>([]);
const commitFilesLoading = ref(false);
const commitSelected = ref<string | null>(null);
const commitDiff = ref<string | null>(null);
const commitDiffLoading = ref(false);
/** #253（扫描 P2）：Git 查询失败原因；非空时显示错误条，避免把失败误读成「工作区干净」。 */
const loadError = ref("");

function root() {
  return projectStore.rootPath;
}

async function loadChanges() {
  const r = root();
  if (!r) return;
  try {
    const res = await fetch(`/api/project/git/changes?repo=${encodeURIComponent(r)}&limit=20`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    isRepo.value = data.isRepo;
    commits.value = data.commits || [];
    uncommittedFiles.value = data.uncommittedFiles || [];
    loadError.value = "";
    // 列表刷新后，重校已打开的详情（保持打开但拉取最新 diff，或文件已不存在则收起）
    reconcileDetail();
  } catch (e) {
    loadError.value = e instanceof Error ? e.message : String(e);
    console.warn("[ChangeRecord] 加载 Git 状态失败", e);
  }
}

function toggleUncommitted() {
  uncommittedOpen.value = !uncommittedOpen.value;
  if (!uncommittedOpen.value) uncommittedSelected.value = null;
}

async function onSelectUncommitted(file: string) {
  uncommittedSelected.value = file;
  uncommittedDiff.value = null;
  uncommittedDiffLoading.value = true;
  try {
    const r = root();
    const res = await fetch(`/api/project/git/file-diff?repo=${encodeURIComponent(r)}&file=${encodeURIComponent(file)}`);
    if (res.ok) {
      const data = await res.json();
      uncommittedDiff.value = data.diff || "";
    }
  } catch (e) {
    loadError.value = `读取文件差异失败：${e instanceof Error ? e.message : String(e)}`;
    console.warn("[ChangeRecord] 读取未提交 diff 失败", e);
  } finally {
    uncommittedDiffLoading.value = false;
  }
}

async function fetchCommitFiles(hash: string) {
  const r = root();
  const res = await fetch(`/api/project/git/commit?repo=${encodeURIComponent(r)}&hash=${encodeURIComponent(hash)}`);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = await res.json();
  commitFiles.value = data.files || [];
}

async function onToggleCommit(hash: string) {
  if (activeCommit.value === hash) {
    activeCommit.value = null;
    commitSelected.value = null;
    return;
  }
  activeCommit.value = hash;
  commitSelected.value = null;
  commitFiles.value = [];
  commitFilesLoading.value = true;
  try {
    await fetchCommitFiles(hash);
    loadError.value = "";
  } catch (e) {
    loadError.value = `读取提交文件列表失败：${e instanceof Error ? e.message : String(e)}`;
    console.warn("[ChangeRecord] 读取提交文件列表失败", e);
  } finally {
    commitFilesLoading.value = false;
  }
}

/**
 * 实时刷新（changesVersion 自增）后重校「已打开的详情」：
 * - 文件仍在变更列表中 → 重新拉取最新 diff（消除旧内容滞后）；
 * - 文件已不在列表中（如被提交）→ 自动收起详情。
 * 切换工作区时选中已被清空，此处对两者均为 no-op。
 */
function reconcileDetail() {
  // 未提交变更详情
  if (uncommittedSelected.value) {
    const still = uncommittedFiles.value.some((f) => f.path === uncommittedSelected.value);
    if (!still) {
      uncommittedSelected.value = null;
      uncommittedDiff.value = null;
    } else {
      onSelectUncommitted(uncommittedSelected.value);
    }
  }
  // 提交历史详情：刷新该提交文件列表并重校选中文件
  if (activeCommit.value) {
    commitFilesLoading.value = true;
    fetchCommitFiles(activeCommit.value)
      .then(() => {
        if (commitSelected.value) {
          const still = commitFiles.value.some((f) => f.path === commitSelected.value);
          if (!still) {
            commitSelected.value = null;
            commitDiff.value = null;
          } else {
            onSelectCommitFile(commitSelected.value);
          }
        }
      })
      .finally(() => {
        commitFilesLoading.value = false;
      });
  }
}

async function onSelectCommitFile(file: string) {
  commitSelected.value = file;
  commitDiff.value = null;
  commitDiffLoading.value = true;
  try {
    const r = root();
    const h = activeCommit.value || "";
    const res = await fetch(`/api/project/git/file-diff?repo=${encodeURIComponent(r)}&hash=${encodeURIComponent(h)}&file=${encodeURIComponent(file)}`);
    if (res.ok) {
      const data = await res.json();
      commitDiff.value = data.diff || "";
    }
  } catch (e) {
    loadError.value = `读取提交差异失败：${e instanceof Error ? e.message : String(e)}`;
    console.warn("[ChangeRecord] 读取提交 diff 失败", e);
  } finally {
    commitDiffLoading.value = false;
  }
}

onMounted(loadChanges);
watch(() => projectStore.rootPath, (p) => {
  if (p) {
    // 切换工作区后重置 drill-down 状态并重新拉取
    activeCommit.value = null;
    commitSelected.value = null;
    uncommittedSelected.value = null;
    loadChanges();
  }
});
// Agent 写文件(file_changed)/任务结束会自增 changesVersion，实时刷新变更记录，
// 解决「左列文件已变更、右侧变更记录仍显示干净」的滞后问题。
watch(() => projectStore.changesVersion, () => {
  if (projectStore.rootPath) loadChanges();
});
</script>

<style scoped>
.change-record {
  display: flex;
  flex-direction: column;
  height: 100%;
  overflow: hidden;
}

.cr-section {
  display: flex;
  flex-direction: column;
  overflow: hidden;
  border-bottom: 1px solid var(--border);
}

.cr-commits {
  flex: 1;
  min-height: 120px;
}

.cr-section-head {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 8px 12px;
  cursor: pointer;
  user-select: none;
  flex-shrink: 0;
}

.cr-section-head:hover {
  background: var(--bg-input);
}

.cr-caret {
  display: inline-block;
  font-size: 12px;
  color: var(--text-muted);
  transition: transform 0.15s;
  transform: rotate(90deg);
}

.cr-caret.collapsed {
  transform: rotate(0deg);
}

.cr-caret.small {
  font-size: 10px;
}

.cr-title {
  font-size: 12px;
  font-weight: 600;
  color: var(--text-muted);
  text-transform: uppercase;
  letter-spacing: 0.5px;
}

.cr-badge {
  margin-left: auto;
  font-size: 11px;
  padding: 1px 7px;
  border-radius: 10px;
  background: rgba(243, 139, 168, 0.15);
  color: var(--danger);
  font-weight: 600;
}

.cr-badge.clean {
  background: rgba(166, 227, 161, 0.15);
  color: var(--success);
}

.cr-badge.notrepo {
  background: rgba(148, 163, 184, 0.15);
  color: var(--text-muted);
}

.cr-section-body {
  padding: 0 12px 10px;
  overflow: auto;
}

.cr-commits-body {
  flex: 1;
}

.cr-hint {
  font-size: 12px;
  color: var(--text-muted);
  padding: 6px 0;
}

.cr-error {
  margin: 8px 10px 0;
  padding: 6px 8px;
  border-radius: 6px;
  font-size: 12px;
  color: var(--danger-color, #f56c6c);
  background: rgba(245, 108, 108, 0.1);
}

.cr-commit {
  border-bottom: 1px solid var(--border);
}

.cr-commit:last-child {
  border-bottom: none;
}

.cr-commit-head {
  display: flex;
  align-items: flex-start;
  gap: 6px;
  padding: 7px 0;
  cursor: pointer;
}

.cr-commit-head:hover {
  background: var(--bg-input);
}

.cr-commit-meta {
  min-width: 0;
  flex: 1;
}

.cr-commit-msg {
  font-size: 13px;
  color: var(--text-primary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.cr-commit-sub {
  font-size: 11px;
  color: var(--text-muted);
  margin-top: 2px;
}

.cr-commit-files {
  padding: 4px 0 10px 18px;
}
</style>
