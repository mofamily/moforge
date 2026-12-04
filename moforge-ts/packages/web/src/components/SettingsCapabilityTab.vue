<template>
  <div class="cap-tab">
    <header class="cap-head">
      <div>
        <h4 class="cap-title">Agent 能力</h4>
        <p class="cap-sub">
          以下是当前 Agent 实际注册的全部工具（{{ tools.length }} 个），按用途分组展示。
          风险等级与是否需要授权由权限策略实时裁决。
        </p>
      </div>
      <button class="cap-refresh" :disabled="loading" @click="load">
        <el-icon :class="{ 'is-loading': loading }"><Refresh /></el-icon>
        刷新
      </button>
    </header>

    <div class="cap-filters">
      <el-input
        v-model="keyword"
        class="cap-search"
        size="small"
        placeholder="搜索工具名或描述…"
        clearable
      >
        <template #prefix><el-icon><Search /></el-icon></template>
      </el-input>
      <el-select v-model="riskFilter" class="cap-risk-filter" size="small" placeholder="风险等级">
        <el-option label="全部风险" value="all" />
        <el-option label="安全" value="safe" />
        <el-option label="中风险" value="moderate" />
        <el-option label="有风险" value="risky" />
        <el-option label="高风险" value="dangerous" />
      </el-select>
    </div>

    <div v-if="loading" class="cap-hint">加载中…</div>
    <div v-else-if="!tools.length" class="cap-hint">
      暂无工具信息（后端未就绪，或 core dist 未重建）。
    </div>
    <div v-else-if="!groups.length" class="cap-hint">没有匹配的工具。</div>
    <div v-else class="cap-groups">
      <section v-for="g in groups" :key="g.name" class="cap-group">
        <button
          class="cap-group-title"
          :class="{ collapsed: !isExpanded(g.name) }"
          @click="toggleGroup(g.name)"
        >
          <el-icon class="cap-group-chevron"><ArrowRight /></el-icon>
          <span class="cap-group-name">{{ g.name }}</span>
          <span class="cap-group-count">{{ g.items.length }}</span>
        </button>
        <div v-show="isExpanded(g.name)" class="cap-items">
          <div v-for="t in g.items" :key="t.name" class="cap-item">
            <div class="cap-item-head">
              <code class="cap-name">{{ t.name }}</code>
              <span class="cap-risk" :class="`risk-${t.riskLevel}`">{{ riskLabel(t.riskLevel) }}</span>
              <span v-if="t.requiresApproval" class="cap-approve">需授权</span>
            </div>
            <div class="cap-desc">{{ t.description }}</div>
          </div>
        </div>
      </section>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref, watch } from "vue";
import { ArrowRight, Refresh, Search } from "@element-plus/icons-vue";
import { getAuthHeaders } from "../api/auth";

/**
 * SettingsCapabilityTab —— 设置面板「能力」页（#61）。
 *
 * 原「Agent 能力清单」放在右栏轨迹 tab 右侧，用户反馈不符合预期：
 * 能力属于「Agent 配置/认知」范畴，应放进设置（Agent 分组下），并支持按功能分组 + 搜索过滤，
 * 这样查看更合理、更友好。本组件复用后端 `GET /api/stats/tools`（实际注册的工具真相源）。
 */
interface ToolInfo {
  name: string;
  description: string;
  riskLevel: string;
  requiresApproval: boolean;
}

const tools = ref<ToolInfo[]>([]);
const loading = ref(true);
const keyword = ref("");
const riskFilter = ref("all");

/**
 * 折叠状态：记录「已展开」的组名。默认只展开前 2 组（长列表更清爽，用户点标题即可展开）。
 * 用 Set 而非对象，增删更直观；Vue 3 对 ref(Set) 的响应式可正常触发（.value 整体替换或原地增删后手动触发）。
 */
const expandedGroups = ref<Set<string>>(new Set());
/** 用户是否手动操作过折叠（一旦操作，默认展开策略不再覆盖其选择）。 */
const manualTouched = ref(false);

/** 组是否展开：搜索时强制全展开（否则匹配结果藏在折叠组里，用户看不到）。 */
function isExpanded(name: string): boolean {
  if (keyword.value.trim()) return true;
  return expandedGroups.value.has(name);
}

/** 切换某组折叠状态（搜索态下不响应，避免与「搜索强制全展开」冲突）。 */
function toggleGroup(name: string) {
  if (keyword.value.trim()) return;
  manualTouched.value = true;
  const next = new Set(expandedGroups.value);
  if (next.has(name)) next.delete(name);
  else next.add(name);
  expandedGroups.value = next;
}

/** 工具名前缀 → 分组中文名（覆盖 12 个工具族；未命中归「其他」） */
const GROUP_RULES: Array<{ name: string; test: (n: string) => boolean }> = [
  { name: "文件", test: (n) => /^(read_file|write_file|edit_file|delete_file|list_files)$/.test(n) },
  { name: "搜索", test: (n) => /^(grep|glob|rag_search|rag_index)$/.test(n) },
  { name: "Git", test: (n) => n.startsWith("git_") },
  { name: "网络", test: (n) => n.startsWith("web_") },
  { name: "终端与进程", test: (n) => /^(bash|background_terminal|process_kill|process_list)$/.test(n) },
  { name: "项目构建", test: (n) => /^(build|install_deps|test|lint|typecheck|project_detect)$/.test(n) },
  { name: "代码生成", test: (n) => /^(apply_patch|write_files)$/.test(n) },
  { name: "浏览器", test: (n) => n.startsWith("browser_") },
  { name: "图像", test: (n) => n.startsWith("image_") },
  { name: "任务", test: (n) => n.startsWith("task_") },
  { name: "交互", test: (n) => /^(ask_user|preview|env_check|user_preference)$/.test(n) },
];

/** 过滤后的工具（关键词 + 风险等级） */
const filtered = computed(() => {
  const kw = keyword.value.trim().toLowerCase();
  return tools.value.filter((t) => {
    if (riskFilter.value !== "all" && t.riskLevel !== riskFilter.value) return false;
    if (!kw) return true;
    return t.name.toLowerCase().includes(kw) || (t.description || "").toLowerCase().includes(kw);
  });
});

const groups = computed(() => {
  const out: Array<{ name: string; items: ToolInfo[] }> = [];
  const others: ToolInfo[] = [];
  for (const rule of GROUP_RULES) {
    const items = filtered.value.filter((t) => rule.test(t.name));
    if (items.length) out.push({ name: rule.name, items });
  }
  for (const t of filtered.value) {
    if (!GROUP_RULES.some((r) => r.test(t.name))) others.push(t);
  }
  if (others.length) out.push({ name: "其他", items: others });
  return out;
});

/**
 * 默认展开策略：数据首次加载后，展开前 2 个有内容的组，其余折叠。
 * 只在「用户尚未手动操作过」时应用一次（manualTouched 守门），避免覆盖用户的选择。
 */
watch(groups, (gs) => {
  if (manualTouched.value) return;
  if (expandedGroups.value.size > 0) return;
  const firstTwo = gs.slice(0, 2).map((g) => g.name);
  if (firstTwo.length) expandedGroups.value = new Set(firstTwo);
});

function riskLabel(level: string): string {
  switch (level) {
    case "moderate": return "中风险";
    case "risky": return "有风险";
    case "dangerous": return "高风险";
    default: return "安全";
  }
}

async function load() {
  loading.value = true;
  try {
    const res = await fetch("/api/stats/tools", { headers: { ...getAuthHeaders() } });
    if (res.ok) {
      const data = await res.json();
      tools.value = Array.isArray(data.tools) ? (data.tools as ToolInfo[]) : [];
    }
  } catch {
    /* 网络异常不致命 */
  } finally {
    loading.value = false;
  }
}

onMounted(load);
</script>

<style scoped>
.cap-tab {
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
}
.cap-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16px;
  margin-bottom: 14px;
}
.cap-title {
  margin: 0 0 4px;
  font-size: 15px;
  font-weight: 600;
  color: var(--text-primary);
}
.cap-sub {
  margin: 0;
  font-size: 12px;
  line-height: 1.6;
  color: var(--text-muted);
  max-width: 560px;
}
.cap-refresh {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 5px 12px;
  font-size: 12px;
  border: 1px solid var(--border);
  border-radius: 6px;
  background: var(--bg-input);
  color: var(--text-secondary);
  cursor: pointer;
  flex-shrink: 0;
}
.cap-refresh:hover:not(:disabled) { border-color: var(--accent); color: var(--accent); }
.cap-refresh:disabled { opacity: 0.6; cursor: not-allowed; }

.cap-filters {
  display: flex;
  gap: 10px;
  margin-bottom: 14px;
}
.cap-search { flex: 1; }
.cap-risk-filter { width: 130px; flex-shrink: 0; }

.cap-hint {
  padding: 24px 4px;
  font-size: 12px;
  color: var(--text-muted);
}
.cap-groups {
  flex: 1;
  overflow-y: auto;
  padding-bottom: 16px;
}
.cap-group { margin-bottom: 14px; }
/* 组标题现为可点击按钮（折叠开关）：重置按钮默认样式，整行可点 */
.cap-group-title {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  margin-bottom: 8px;
  padding: 6px 8px;
  border: none;
  border-bottom: 1px solid var(--border);
  border-radius: 6px 6px 0 0;
  background: transparent;
  cursor: pointer;
  text-align: left;
  transition: background 0.15s;
}
.cap-group-title:hover { background: var(--bg-input); }
.cap-group-chevron {
  font-size: 12px;
  color: var(--text-muted);
  transition: transform 0.18s;
  flex-shrink: 0;
}
.cap-group-title.collapsed .cap-group-chevron { transform: rotate(0deg); }
.cap-group-title:not(.collapsed) .cap-group-chevron { transform: rotate(90deg); }
.cap-group-name {
  font-size: 12px;
  font-weight: 700;
  color: var(--text-secondary);
  letter-spacing: 0.3px;
}
.cap-group-count {
  margin-left: auto;
  font-size: 11px;
  color: var(--text-muted);
  background: var(--bg-input);
  padding: 0 6px;
  border-radius: 999px;
}
.cap-items {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(260px, 1fr));
  gap: 8px;
}
.cap-item {
  border: 1px solid var(--border);
  border-radius: 8px;
  padding: 8px 10px;
  background: var(--bg-input);
}
.cap-item-head {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}
.cap-name {
  font-family: var(--font-mono, monospace);
  font-size: 12px;
  font-weight: 600;
  color: var(--text-primary);
}
.cap-risk {
  font-size: 10px;
  padding: 0 6px;
  border-radius: 999px;
  background: var(--bg-secondary, rgba(0, 0, 0, 0.05));
  color: var(--text-muted);
}
.cap-risk.risk-dangerous { color: var(--danger, #dc2626); }
.cap-risk.risk-risky, .cap-risk.risk-moderate { color: var(--warning, #b45309); }
.cap-risk.risk-safe { color: var(--success, #16a34a); }
.cap-approve {
  font-size: 10px;
  padding: 0 6px;
  border-radius: 999px;
  color: var(--warning, #b45309);
  background: rgba(245, 158, 11, 0.14);
}
.cap-desc {
  margin-top: 4px;
  font-size: 11.5px;
  line-height: 1.55;
  color: var(--text-muted);
}
</style>
