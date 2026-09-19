<template>
  <div class="tool-catalog">
    <div class="tc-head">
      <span>Agent 能力 · 已注册 {{ tools.length }} 个工具</span>
      <button class="tc-refresh" @click="load">刷新</button>
    </div>

    <div v-if="loading" class="tc-hint">加载中…</div>
    <div v-else-if="!tools.length" class="tc-hint">
      暂无工具信息（后端未就绪，或 core dist 未重建）
    </div>
    <div v-else class="tc-groups">
      <div v-for="g in groups" :key="g.name" class="tc-group">
        <div class="tc-group-title">
          {{ g.name }}<span class="tc-count">{{ g.items.length }}</span>
        </div>
        <div v-for="t in g.items" :key="t.name" class="tc-item">
          <div class="tc-item-head">
            <code class="tc-name">{{ t.name }}</code>
            <span class="tc-risk" :class="`risk-${t.riskLevel}`">{{ riskLabel(t.riskLevel) }}</span>
            <span v-if="t.requiresApproval" class="tc-approve">需授权</span>
          </div>
          <div class="tc-desc">{{ t.description }}</div>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from "vue";
import { getAuthHeaders } from "../api/auth";

/**
 * ToolCatalogPanel（#34）——「Agent 能做什么」能力清单。
 *
 * 从后端 `GET /api/stats/tools` 拉取**实际注册**的工具（名称/描述/风险/是否需授权），
 * 按用途分组展示，让用户清楚知道我们的 agent 具备哪些能力。
 */
interface ToolInfo {
  name: string;
  description: string;
  riskLevel: string;
  requiresApproval: boolean;
}

const tools = ref<ToolInfo[]>([]);
const loading = ref(true);

/** 工具名前缀 → 分组中文名（尽量覆盖 12 个工具族；未命中归「其他」） */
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

const groups = computed(() => {
  const out: Array<{ name: string; items: ToolInfo[] }> = [];
  const others: ToolInfo[] = [];
  for (const rule of GROUP_RULES) {
    const items = tools.value.filter((t) => rule.test(t.name));
    if (items.length) out.push({ name: rule.name, items });
  }
  for (const t of tools.value) {
    if (!GROUP_RULES.some((r) => r.test(t.name))) others.push(t);
  }
  if (others.length) out.push({ name: "其他", items: others });
  return out;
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
.tool-catalog {
  display: flex;
  flex-direction: column;
  height: 100%;
  overflow: hidden;
}
.tc-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 8px 12px;
  font-size: 12px;
  color: var(--text-secondary);
  border-bottom: 1px solid var(--border);
}
.tc-refresh {
  font-size: 11px;
  padding: 2px 8px;
  border: 1px solid var(--border);
  border-radius: 6px;
  background: var(--bg-input);
  color: var(--text-secondary);
  cursor: pointer;
}
.tc-hint {
  padding: 16px 12px;
  font-size: 12px;
  color: var(--text-muted);
}
.tc-groups {
  flex: 1;
  overflow-y: auto;
  padding: 8px 10px 16px;
}
.tc-group { margin-bottom: 12px; }
.tc-group-title {
  font-size: 11px;
  font-weight: 600;
  color: var(--text-secondary);
  margin-bottom: 4px;
  display: flex;
  align-items: center;
  gap: 6px;
}
.tc-count {
  font-weight: 400;
  color: var(--text-muted);
}
.tc-item {
  border-left: 2px solid var(--border);
  padding: 4px 8px;
  margin-bottom: 4px;
  background: var(--bg-input);
  border-radius: 0 4px 4px 0;
}
.tc-item-head {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}
.tc-name {
  font-family: var(--font-mono, monospace);
  font-size: 11.5px;
  color: var(--text-primary);
}
.tc-risk {
  font-size: 10px;
  padding: 0 6px;
  border-radius: 999px;
  background: var(--bg-secondary, rgba(0, 0, 0, 0.05));
  color: var(--text-muted);
}
.tc-risk.risk-dangerous { color: var(--danger, #dc2626); }
.tc-risk.risk-risky, .tc-risk.risk-moderate { color: var(--warning, #b45309); }
.tc-approve {
  font-size: 10px;
  padding: 0 6px;
  border-radius: 999px;
  color: var(--warning, #b45309);
  background: rgba(245, 158, 11, 0.14);
}
.tc-desc {
  font-size: 11.5px;
  line-height: 1.5;
  color: var(--text-muted);
  margin-top: 2px;
}
</style>
