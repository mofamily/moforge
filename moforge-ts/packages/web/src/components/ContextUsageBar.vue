<template>
  <div class="ctx-usage">
    <el-popover placement="bottom" :width="300" trigger="hover" :show-after="120">
      <template #reference>
        <button class="ctx-chip" :class="level" type="button" :title="`上下文占用 ${pct}%`">
          <span class="ctx-bar">
            <span class="ctx-fill" :style="{ width: pct + '%' }" />
          </span>
          <span class="ctx-text">
            上下文 {{ formatTokens(total) }} / {{ formatTokens(ctxWin) }}
            <em class="ctx-src" :class="{ 'is-fallback': windowSource === 'fallback' }" :title="sourceHint">{{ sourceTag }}</em>
          </span>
        </button>
      </template>

      <div class="ctx-detail">
        <div class="ctx-detail-title">上下文窗口占用</div>
        <div class="ctx-hint">窗口分母：{{ sourceHint }}（{{ formatTokens(ctxWin) }}）</div>
        <div class="ctx-row">
          <span>历史对话</span><b>{{ formatTokens(history) }}</b>
        </div>
        <div class="ctx-row">
          <span>检索召回</span><b>{{ formatTokens(retrieved) }}</b>
        </div>
        <div class="ctx-row">
          <span>系统 / 固定</span><b>{{ formatTokens(context) }}</b>
        </div>
        <div class="ctx-row ctx-total">
          <span>单轮合计</span><b>{{ formatTokens(total) }}（{{ pct }}%）· {{ usageSourceLabel }}</b>
        </div>
        <div v-if="calibration && calibration.samples > 0" class="ctx-topics">
          校准系数 ×{{ calibration.factor.toFixed(2) }}（{{ calibration.samples }} 轮样本，用于自动压缩阈值）
        </div>
        <div v-if="topics.length" class="ctx-topics">话题：{{ topics.join("、") }}</div>

        <div class="ctx-actions">
          <el-button size="small" type="primary" plain :loading="compacting" @click="onCompact">
            压缩上下文
          </el-button>
        </div>
        <div v-if="isOllamaEstimated" class="ctx-hint ctx-hint-warn">
          当前使用本地 Ollama 模型：该服务未回传真实 token 用量，以上数值为字符估算，仅供参考。
        </div>
        <div class="ctx-hint">
          占用接近上限时 Agent 会自动压缩历史；也可手动触发，把较早的对话摘要为一条、释放上下文空间。
        </div>
      </div>
    </el-popover>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from "vue";
import { ElMessage } from "element-plus";
import { useAgent } from "../composables/useAgent";
import { useSessionStore } from "../stores/session";
import { useSettingsStore } from "../stores/settings";
import { formatTokens, DEFAULT_CONTEXT_WINDOW } from "../config/modelCatalog";
import { getAuthHeaders } from "../api/auth";

/**
 * 上下文窗口占用指示器（对标第三方 Agent 顶部的上下文条）。
 *
 * 数据来自 WS 下发的 context_usage 事件（agent.contextUsage）：分段为字符估算口径，
 * #58 起合计优先采用上一轮接口实测值（measured），Ollama 等未回传实测时退回估算并展示说明。
 * 用「当前模型上下文窗口」（本地目录 getContextWindow）作分母算占比，进度条按阈值变色。
 * 内置「压缩上下文」按钮，调用 POST /api/chat/compact 把较早的对话摘要落库，释放上下文空间。
 */
const agent = useAgent();
const sessionStore = useSessionStore();
const settingsStore = useSettingsStore();

/** #197：当前模型的有效窗口上限：手动覆盖 > 接口值 > 统一兜底档位（不再读静态目录） */
const ctxWin = computed(() => settingsStore.effectiveContextWindow || DEFAULT_CONTEXT_WINDOW);

/** #197：窗口分母的数据出处，页面明示「接口 / 兜底 / 手填」，避免把兜底值误当实测值。 */
const windowSource = computed(() => settingsStore.activeWindowSource || "fallback");
const sourceTag = computed(() => ({
  official: "官方接口",
  runtime: "接口",
  override: "手填",
  fallback: "兜底",
} as Record<string, string>)[windowSource.value] || "兜底");
const sourceHint = computed(() => ({
  official: "来自百炼官方 /api/v1/models，已写入 model_meta 表",
  runtime: "来自厂商 /v1/models 回传，已写入 model_meta 表",
  override: "由用户在设置中手动覆盖",
  fallback: "接口未取到窗口，使用全局统一兜底档位",
} as Record<string, string>)[windowSource.value] || "");

/** 取 context_usage 事件累积的用量（字段缺省为 0） */
const usage = computed(() => agent.contextUsage.value);
const history = computed(() => Number(usage.value.historyTokens) || 0);
const retrieved = computed(() => Number(usage.value.retrievedTokens) || 0);
const context = computed(() => Number(usage.value.contextTokens) || 0);
const topics = computed<string[]>(() => (usage.value.topics as string[]) || []);
/** #58:上一轮真实用量（Provider 回传 usage 时才有；Ollama 旧版等无 usage → undefined → 退回估算） */
const measured = computed(() => usage.value.measured);
/** #58:校准因子 EMA（估算/实测比），供明细展示决策口径 */
const calibration = computed(() => usage.value.calibration);
/** #58:进度条分子实测优先——有上一轮真实 prompt 用量用之，否则退回估算合计 */
const total = computed(() => {
  const m = measured.value;
  if (m && m.promptTokens > 0) return m.promptTokens;
  return Number(usage.value.totalTokens) || 0;
});
/** #58:合计口径标注 */
const usageSourceLabel = computed(() =>
  measured.value && measured.value.promptTokens > 0 ? "实测（上一轮调用）" : "估算",
);
/** #58:本地 Ollama 且未回传实测 → 展示估算兜底场景说明 */
const isOllamaEstimated = computed(
  () =>
    settingsStore.activeProvider?.id === "ollama" &&
    !(measured.value && measured.value.promptTokens > 0),
);

/** 占用百分比（封顶 100，分母兜底避免 NaN） */
const pct = computed(() => {
  const win = ctxWin.value || DEFAULT_CONTEXT_WINDOW;
  return Math.max(0, Math.min(100, Math.round((total.value / win) * 100)));
});

/** 阈值配色：<70% 正常 / 70~90% 警告 / ≥90% 危险 */
const level = computed(() => (pct.value >= 90 ? "danger" : pct.value >= 70 ? "warn" : "ok"));

const compacting = ref(false);

/** 手动压缩上下文：调用服务端接口，把较早对话摘要落库 */
async function onCompact() {
  const sessionId = sessionStore.activeSessionId;
  if (!sessionId) {
    ElMessage.warning("请先选择一个会话");
    return;
  }
  compacting.value = true;
  try {
    const res = await fetch("/api/chat/compact", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...getAuthHeaders() },
      body: JSON.stringify({ sessionId }),
    });
    const data = (await res.json()) as { ok?: boolean; beforeCount?: number; afterCount?: number; error?: string };
    if (!res.ok || !data.ok) {
      ElMessage.error("压缩失败：" + (data.error || res.statusText));
    } else {
      ElMessage.success(
        `已压缩上下文（${data.beforeCount ?? "?"} → ${data.afterCount ?? "?"} 条消息），下次对话将使用摘要`,
      );
    }
  } catch (e) {
    ElMessage.error("压缩请求异常：" + (e instanceof Error ? e.message : String(e)));
  } finally {
    compacting.value = false;
  }
}
</script>

<style scoped>
.ctx-usage {
  display: inline-flex;
  align-items: center;
}
.ctx-chip {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 4px 10px;
  background: var(--bg-input, #f5f7fa);
  border: 1px solid var(--border, #e4e7ed);
  border-radius: 999px;
  cursor: pointer;
  transition: border-color 0.15s, box-shadow 0.15s;
}
.ctx-chip:hover { border-color: var(--accent); }
.ctx-bar {
  width: 64px;
  height: 5px;
  border-radius: 999px;
  background: rgba(144, 147, 153, 0.25);
  overflow: hidden;
  flex-shrink: 0;
}
.ctx-fill {
  display: block;
  height: 100%;
  border-radius: 999px;
  background: #67c23a;
  transition: width 0.4s ease, background 0.3s;
}
.ctx-chip.warn .ctx-fill { background: #e6a23c; }
.ctx-chip.danger .ctx-fill { background: #f56c6c; }
.ctx-chip.warn { border-color: rgba(230, 162, 60, 0.5); }
.ctx-chip.danger { border-color: rgba(245, 108, 108, 0.5); box-shadow: 0 0 0 2px rgba(245, 108, 108, 0.12); }
.ctx-text {
  font-size: 11.5px;
  color: var(--text-secondary);
  font-family: var(--font-mono, monospace);
  white-space: nowrap;
}

/* popover 内明细 */
.ctx-detail { font-size: 12px; }
.ctx-detail-title {
  font-weight: 600;
  color: var(--text-primary);
  margin-bottom: 8px;
}
.ctx-row {
  display: flex;
  justify-content: space-between;
  padding: 3px 0;
  color: var(--text-secondary);
}
.ctx-row b { color: var(--text-primary); font-family: var(--font-mono, monospace); }
.ctx-total {
  border-top: 1px dashed var(--border, #e4e7ed);
  margin-top: 4px;
  padding-top: 6px;
  font-weight: 600;
}
.ctx-topics {
  margin-top: 6px;
  color: var(--text-muted);
  font-size: 11px;
  line-height: 1.5;
}
.ctx-actions {
  margin-top: 10px;
  display: flex;
  justify-content: flex-end;
}
.ctx-hint {
  margin-top: 8px;
  font-size: 11px;
  color: var(--text-muted);
  line-height: 1.5;
}
.ctx-hint-warn {
  color: var(--el-color-warning, #e6a23c);
}

/* #197 窗口分母来源角标 */
.ctx-src {
  font-style: normal;
  font-size: 10px;
  padding: 1px 5px;
  border-radius: 4px;
  margin-left: 4px;
  background: rgba(var(--accent-rgb), 0.14);
  color: var(--accent);
}
.ctx-src.is-fallback {
  background: var(--bg-input);
  color: var(--text-muted);
}
</style>
