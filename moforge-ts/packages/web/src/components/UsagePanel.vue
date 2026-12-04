<template>
  <div class="usage-panel">
    <div class="up-header">
      <span class="up-title">Token 用量</span>
      <button class="up-btn" @click="refresh">刷新</button>
    </div>

    <!-- 当前会话 -->
    <div class="up-section">
      <div class="up-section-title">
        本会话
        <span v-if="sessionId" class="up-sid">{{ sessionId.slice(0, 8) }}</span>
        <span v-else class="up-muted">（未选择会话）</span>
      </div>
      <div v-if="sessionStat" class="up-grid">
        <div class="up-cell">
          <div class="up-num">{{ sessionStat.totalTokens }}</div>
          <div class="up-label">总 token</div>
        </div>
        <div class="up-cell">
          <div class="up-num">{{ sessionStat.promptTokens }}</div>
          <div class="up-label">输入</div>
        </div>
        <div class="up-cell">
          <div class="up-num">{{ sessionStat.completionTokens }}</div>
          <div class="up-label">输出</div>
        </div>
        <div class="up-cell">
          <div class="up-num">${{ fmtCost(sessionStat.costUsd) }}</div>
          <div class="up-label">估算成本</div>
        </div>
        <div class="up-cell">
          <div class="up-num">{{ sessionStat.llmCalls }}</div>
          <div class="up-label">LLM 调用</div>
        </div>
        <div class="up-cell">
          <div class="up-num">{{ sessionStat.toolCalls }}</div>
          <div class="up-label">工具调用</div>
        </div>
      </div>
      <div v-else class="up-muted">暂无数据</div>

      <!-- 按模型明细（来自 usage_stats，层2 权威源） -->
      <table v-if="usageRows.length" class="up-table">
        <thead>
          <tr><th>模型</th><th>输入</th><th>输出</th><th>合计</th><th>成本$</th></tr>
        </thead>
        <tbody>
          <tr v-for="r in usageRows" :key="r.model">
            <td>{{ r.model || "unknown" }}</td>
            <td>{{ r.promptTokens }}</td>
            <td>{{ r.completionTokens }}</td>
            <td>{{ r.totalTokens }}</td>
            <td>{{ fmtCost(r.costUsd) }}</td>
          </tr>
        </tbody>
      </table>
    </div>

    <!-- 全局 -->
    <div class="up-section">
      <div class="up-section-title">全部会话</div>
      <div v-if="totalStat" class="up-grid">
        <div class="up-cell">
          <div class="up-num">{{ totalStat.totalTokens }}</div>
          <div class="up-label">总 token</div>
        </div>
        <div class="up-cell">
          <div class="up-num">{{ totalStat.sessions }}</div>
          <div class="up-label">会话数</div>
        </div>
        <div class="up-cell">
          <div class="up-num">{{ totalStat.llmCalls }}</div>
          <div class="up-label">LLM 调用</div>
        </div>
        <div class="up-cell">
          <div class="up-num">{{ totalStat.toolCalls }}</div>
          <div class="up-label">工具调用</div>
        </div>
        <div class="up-cell">
          <div class="up-num">${{ fmtCost(totalStat.costUsd) }}</div>
          <div class="up-label">估算成本</div>
        </div>
        <div class="up-cell">
          <div class="up-num">{{ totalStat.turns }}</div>
          <div class="up-label">轮次</div>
        </div>
      </div>
      <div v-else class="up-muted">暂无数据</div>
    </div>

    <div class="up-note">数据来自后端 usage_stats（按运行增量累加，权威源）。</div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, watch, onMounted } from "vue";
import { getAuthHeaders } from "../api/auth";
import { useSessionStore } from "../stores/session";
import { useAgent } from "../composables/useAgent";

const sessionStore = useSessionStore();
const agent = useAgent();

interface SessionTokenStat {
  sessionId: string;
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  turns: number;
  llmCalls: number;
  toolCalls: number;
  costUsd: number;
}
interface TotalTokenStat {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  sessions: number;
  turns: number;
  llmCalls: number;
  toolCalls: number;
  costUsd: number;
}
interface UsageRow {
  sessionId: string;
  model: string;
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  costUsd: number;
}

const sessionId = computed(() => sessionStore.activeSessionId || "");
const sessionStat = ref<SessionTokenStat | null>(null);
const totalStat = ref<TotalTokenStat | null>(null);
const usageRows = ref<UsageRow[]>([]);

async function refresh() {
  try {
    const totalRes = await fetch("/api/stats/token/total", { headers: { ...getAuthHeaders() } });
    if (totalRes.ok) totalStat.value = (await totalRes.json()) as TotalTokenStat;
  } catch { /* ignore */ }

  if (sessionId.value) {
    try {
      const sRes = await fetch(`/api/stats/token/session?sessionId=${encodeURIComponent(sessionId.value)}`, {
        headers: { ...getAuthHeaders() },
      });
      if (sRes.ok) sessionStat.value = (await sRes.json()) as SessionTokenStat;
    } catch { /* ignore */ }
    try {
      const uRes = await fetch(`/api/stats?sessionId=${encodeURIComponent(sessionId.value)}`, {
        headers: { ...getAuthHeaders() },
      });
      if (uRes.ok) {
        const data = (await uRes.json()) as { rows: UsageRow[] };
        usageRows.value = data.rows || [];
      }
    } catch { /* ignore */ }
  } else {
    sessionStat.value = null;
    usageRows.value = [];
  }
}

function fmtCost(n: number): string {
  if (n == null) return "0";
  return (n < 0.01 ? n.toPrecision(2) : n.toFixed(4)).toString();
}

onMounted(refresh);
watch(sessionId, refresh);
// 任务结束时刷新用量（成本在 done 事件后才落库）
watch(agent.isRunning, (running) => {
  if (!running) refresh();
});
</script>

<style scoped>
.usage-panel {
  display: flex;
  flex-direction: column;
  /* #200 B：现在由 ChatPanelV3 header 的 Popover 承载，不再撑满右栏底部 */
  max-height: 60vh;
  min-width: 320px;
  overflow-y: auto;
  overflow-x: hidden;
  padding: 10px 12px;
  background: var(--bg-secondary);
  color: var(--text-primary);
}
.up-header {
  display: flex;
  align-items: center;
  margin-bottom: 8px;
}
.up-title {
  font-size: 13px;
  font-weight: 600;
}
.up-btn {
  margin-left: auto;
  font-size: 12px;
  color: var(--text-secondary);
  background: var(--bg-input);
  border: 1px solid var(--border);
  border-radius: 4px;
  padding: 2px 10px;
  cursor: pointer;
}
.up-btn:hover {
  color: var(--text-primary);
  border-color: var(--accent);
}
.up-section {
  margin-bottom: 16px;
  border: 1px solid var(--border);
  border-radius: 6px;
  padding: 8px 10px;
  background: var(--bg-primary);
}
.up-section-title {
  font-size: 12px;
  font-weight: 600;
  color: var(--text-secondary);
  margin-bottom: 8px;
  display: flex;
  align-items: center;
  gap: 6px;
}
.up-sid {
  font-size: 10px;
  color: var(--text-muted);
  background: var(--bg-input);
  border-radius: 3px;
  padding: 0 5px;
}
.up-muted {
  color: var(--text-muted);
  font-size: 12px;
}
.up-grid {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 8px;
}
.up-cell {
  background: var(--bg-input);
  border-radius: 5px;
  padding: 6px 8px;
  text-align: center;
}
.up-num {
  font-size: 16px;
  font-weight: 700;
  color: var(--text-primary);
}
.up-label {
  font-size: 11px;
  color: var(--text-muted);
  margin-top: 2px;
}
.up-table {
  width: 100%;
  border-collapse: collapse;
  margin-top: 10px;
  font-size: 11px;
}
.up-table th,
.up-table td {
  border: 1px solid var(--border);
  padding: 3px 6px;
  text-align: right;
}
.up-table th:first-child,
.up-table td:first-child {
  text-align: left;
}
.up-table th {
  color: var(--text-muted);
  font-weight: 600;
}
.up-note {
  font-size: 11px;
  color: var(--text-muted);
  margin-top: auto;
  padding-top: 8px;
}
</style>
