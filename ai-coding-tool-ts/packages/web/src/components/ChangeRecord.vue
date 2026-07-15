<template>
  <div class="change-record">
    <!-- 未提交变更 -->
    <div class="cr-section">
      <div class="cr-section-head" @click="uncommittedCollapsed = !uncommittedCollapsed">
        <span class="cr-caret" :class="{ collapsed: uncommittedCollapsed }">›</span>
        <span class="cr-title">未提交变更</span>
        <span class="cr-badge" v-if="totalChanges > 0">{{ totalChanges }}</span>
        <span class="cr-badge clean" v-else>干净</span>
      </div>
      <div class="cr-section-body" v-show="!uncommittedCollapsed">
        <div v-if="!changes.isRepo" class="cr-hint">当前目录不是 Git 仓库</div>
        <div v-else-if="totalChanges === 0" class="cr-hint">工作区无未提交改动</div>
        <template v-else>
          <div class="cr-status-row">
            <span v-for="s in statusChips" :key="s.label" class="cr-chip" :class="s.cls">
              {{ s.label }} {{ s.count }}
            </span>
          </div>
          <button class="cr-view-diff" @click="diffOpen = !diffOpen">
            {{ diffOpen ? "收起差异" : "查看完整差异" }}
          </button>
          <div v-if="diffOpen" class="cr-diff-wrap">
            <DiffViewer :diff-content="changes.diff" @close="diffOpen = false" />
          </div>
        </template>
      </div>
    </div>

    <!-- 提交历史 -->
    <div class="cr-section cr-commits">
      <div class="cr-section-head" @click="commitsCollapsed = !commitsCollapsed">
        <span class="cr-caret" :class="{ collapsed: commitsCollapsed }">›</span>
        <span class="cr-title">提交历史</span>
        <span class="cr-badge" v-if="changes.commits.length">{{ changes.commits.length }}</span>
      </div>
      <div class="cr-section-body cr-commits-body" v-show="!commitsCollapsed">
        <div v-if="!changes.isRepo" class="cr-hint">—</div>
        <div v-else-if="changes.commits.length === 0" class="cr-hint">暂无提交记录</div>
        <div v-for="c in changes.commits" :key="c.hash" class="cr-commit">
          <div class="cr-commit-head" @click="toggleCommit(c.hash)">
            <span class="cr-caret small" :class="{ collapsed: expandedCommit !== c.hash }">›</span>
            <div class="cr-commit-meta">
              <div class="cr-commit-msg" :title="c.message">{{ c.message }}</div>
              <div class="cr-commit-sub">{{ c.author }} · {{ c.date }}<span v-if="c.shortstat"> · {{ c.shortstat }}</span></div>
            </div>
          </div>
          <div v-if="expandedCommit === c.hash" class="cr-commit-body">
            <div v-if="commitLoading" class="cr-hint">加载中…</div>
            <template v-else>
              <div class="cr-files" v-if="commitFiles.length">
                <span v-for="f in commitFiles" :key="f" class="cr-file" :title="f">{{ f }}</span>
              </div>
              <div class="cr-diff-wrap">
                <DiffViewer :diff-content="commitDiff" @close="expandedCommit = null" />
              </div>
            </template>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, onMounted, watch } from "vue";
import { useProjectStore } from "../stores/project";
import DiffViewer from "./DiffViewer.vue";

/**
 * ChangeRecord —— 右列「变更记录」面板（P2-4）。
 * 职责：通过后端 /api/project/git/changes 拉取未提交改动与提交历史；
 * 「未提交变更」可展开查看完整 diff；「提交历史」每条可点击懒加载该次提交 diff 与文件列表。
 * 数据来源为 projectStore.rootPath 对应的 Git 仓库；非仓库时给出友好提示。
 */

interface GitStatus { modified: string[]; added: string[]; deleted: string[]; untracked: string[]; renamed: string[]; }
interface GitCommit { hash: string; author: string; date: string; message: string; shortstat: string; }
interface GitChanges {
  rootPath: string;
  isRepo: boolean;
  status: GitStatus;
  diff: string;
  commits: GitCommit[];
}

const projectStore = useProjectStore();

const changes = ref<GitChanges>({
  rootPath: "",
  isRepo: false,
  status: { modified: [], added: [], deleted: [], untracked: [], renamed: [] },
  diff: "",
  commits: [],
});
const uncommittedCollapsed = ref(false);
const commitsCollapsed = ref(false);
const diffOpen = ref(false);
const expandedCommit = ref<string | null>(null);
const commitDiff = ref("");
const commitFiles = ref<string[]>([]);
const commitLoading = ref(false);

const totalChanges = computed(() => {
  const s = changes.value.status;
  return s.modified.length + s.added.length + s.deleted.length + s.untracked.length + s.renamed.length;
});

const statusChips = computed(() => {
  const s = changes.value.status;
  return [
    { label: "修改", count: s.modified.length, cls: "m" },
    { label: "新增", count: s.added.length, cls: "a" },
    { label: "删除", count: s.deleted.length, cls: "d" },
    { label: "未跟踪", count: s.untracked.length, cls: "u" },
    { label: "重命名", count: s.renamed.length, cls: "r" },
  ].filter((c) => c.count > 0);
});

async function loadChanges() {
  const root = projectStore.rootPath;
  if (!root) return;
  try {
    const res = await fetch(`/api/project/git/changes?repo=${encodeURIComponent(root)}&limit=20`);
    if (res.ok) changes.value = await res.json();
  } catch {
    // 网络异常静默兜底
  }
}

async function toggleCommit(hash: string) {
  if (expandedCommit.value === hash) {
    expandedCommit.value = null;
    return;
  }
  expandedCommit.value = hash;
  commitLoading.value = true;
  commitDiff.value = "";
  commitFiles.value = [];
  try {
    const root = projectStore.rootPath;
    const res = await fetch(`/api/project/git/commit?repo=${encodeURIComponent(root)}&hash=${encodeURIComponent(hash)}`);
    if (res.ok) {
      const data = await res.json();
      commitDiff.value = data.diff || "";
      commitFiles.value = data.files || [];
    }
  } catch {
    // 网络异常静默兜底
  } finally {
    commitLoading.value = false;
  }
}

onMounted(loadChanges);
watch(() => projectStore.rootPath, (p) => {
  if (p) {
    // 切换工作区后重置展开态并重新拉取
    expandedCommit.value = null;
    diffOpen.value = false;
    loadChanges();
  }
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

.cr-status-row {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-bottom: 8px;
}

.cr-chip {
  font-size: 11px;
  padding: 2px 8px;
  border-radius: 10px;
  font-weight: 600;
}

.cr-chip.m { background: rgba(249, 226, 175, 0.18); color: #f9e2af; }
.cr-chip.a { background: rgba(166, 227, 161, 0.18); color: var(--success); }
.cr-chip.d { background: rgba(243, 139, 168, 0.18); color: var(--danger); }
.cr-chip.u { background: rgba(137, 180, 250, 0.18); color: var(--accent); }
.cr-chip.r { background: rgba(203, 166, 247, 0.18); color: #cba6f7; }

.cr-view-diff {
  font-size: 12px;
  padding: 4px 12px;
  border: 1px solid var(--border);
  border-radius: var(--radius);
  background: var(--bg-input);
  color: var(--text-secondary);
  cursor: pointer;
}

.cr-view-diff:hover {
  border-color: var(--accent);
  color: var(--text-primary);
}

.cr-diff-wrap {
  margin-top: 8px;
  height: 280px;
  border: 1px solid var(--border);
  border-radius: var(--radius);
  overflow: hidden;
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

.cr-commit-body {
  padding: 6px 0 10px 18px;
}

.cr-files {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  margin-bottom: 8px;
}

.cr-file {
  font-size: 11px;
  font-family: var(--font-mono);
  padding: 1px 6px;
  border-radius: 4px;
  background: var(--bg-input);
  color: var(--text-secondary);
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.cr-commit-body .cr-diff-wrap {
  height: 260px;
}
</style>
