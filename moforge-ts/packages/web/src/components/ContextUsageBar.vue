<template>
  <div class="ctx-usage">
    <el-popover placement="bottom" :width="300" trigger="hover" :show-after="120">
      <template #reference>
        <button class="ctx-chip" :class="level" type="button" :title="`上下文占用 ${pct}%`">
          <span class="ctx-bar">
            <span class="ctx-fill" :style="{ width: pct + '%' }" />
          </span>
          <span class="ctx-text">
            上下文 {{ formatTokens(total) }} / {{ formatTokens(ctxWin) }}（{{ pct }}%）
            <em class="ctx-src" :class="{ 'is-fallback': windowSource === 'fallback' }" :title="sourceHint">{{ sourceTag }}</em>
          </span>
        </button>
      </template>

      <div class="ctx-detail">
        <div class="ctx-detail-title">上下文窗口占用</div>
        <div class="ctx-hint">窗口分母：{{ sourceHint }}（{{ formatTokens(ctxWin) }}）</div>
        <div v-if="windowSource === 'runtime'" class="ctx-hint ctx-hint-warn">
          当前窗口来自厂商 /v1/models 的标称值；部分聚合网关对全部模型统一回报同一数值，可能与模型真实窗口不符。如有出入请在「设置 → 模型 → 展开对应厂商卡片 → 上下文窗口 → 手动覆盖」填写。
        </div>
        <!-- #1209-10：这里全部是 token 估算值，不是对话轮数；旧文案「历史对话 616」被误读成 616 组对话。 -->
        <div class="ctx-hint">下列数值均为 token 估算，不代表对话轮数；未启用 RAG 时检索召回为 0 属正常。</div>
        <div class="ctx-row">
          <span>历史对话 token（估算）</span><b>{{ formatTokens(history) }}</b>
        </div>
        <div class="ctx-row">
          <span>检索召回 token</span><b>{{ formatTokens(retrieved) }}</b>
        </div>
        <div class="ctx-row">
          <span>系统 / 固定 token</span><b>{{ formatTokens(context) }}</b>
        </div>
        <!-- #1209-审查：分项是字符估算、实测是 Provider 回传，两者不是同一口径。
             旧实现把实测合计写在分项下方一行，用户读成「616+0+950 应等于 8.1k」，属展示误导。
             现在：无实测时合计=分项之和；有实测时两行分列并明确标注不可直接相加。 -->
        <div v-if="!hasMeasured" class="ctx-row ctx-total">
          <span>单轮合计（估算 = 分项之和）</span><b>{{ formatTokens(estimateTotal) }}（{{ pct }}%）</b>
        </div>
        <template v-else>
          <div class="ctx-row ctx-total">
            <span>单轮合计（实测 · Provider 回传）</span><b>{{ formatTokens(measuredPrompt) }}（{{ pct }}%）</b>
          </div>
          <div class="ctx-row ctx-measured">
            <span>输入 / 输出</span><b>{{ formatTokens(measuredPrompt) }} / {{ formatTokens(measuredCompletion) }}</b>
          </div>
          <div class="ctx-row ctx-measured" v-if="measuredCached > 0">
            <span>缓存命中</span><b>{{ formatTokens(measuredCached) }}</b>
          </div>
          <div class="ctx-row ctx-estimate-note">
            <span>上方分项为字符估算合计 {{ formatTokens(estimateTotal) }}，与实测口径不同，不可直接相加</span>
          </div>
        </template>
        <div v-if="calibration && calibration.samples > 0" class="ctx-topics">
          校准系数 ×{{ calibration.factor.toFixed(2) }}（{{ calibration.samples }} 轮样本，仅用于压缩阈值，不参与上方实测值）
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
/** #1209-审查：分项之和 = 纯估算口径；实测值单独保留，二者绝不混算 */
const estimateTotal = computed(() => history.value + retrieved.value + context.value);
const hasMeasured = computed(() => !!measured.value && Number(measured.value.promptTokens) > 0);
const measuredPrompt = computed(() => (hasMeasured.value ? Number(measured.value!.promptTokens) : 0));
const measuredCompletion = computed(() => Number(measured.value?.completionTokens) || 0);
const measuredCached = computed(() => Number(measured.value?.cachedTokens) || 0);
/** 进度条分子：有实测用实测，否则用估算（与明细区口径一致） */
const total = computed(() => (hasMeasured.value ? measuredPrompt.value : estimateTotal.value));
/** #58:本地 Ollama 且未回传实测 → 展示估算兜底场景说明 */
const isOllamaEstimated = computed(
  () =>
    /^ollama(?:-|$)/i.test(String(settingsStore.activeProvider?.id || "")) &&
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
.ctx-measured b { color: var(--accent, #409eff); }
.ctx-estimate-note {
  font-size: 10.5px; color: var(--text-muted); line-height: 1.5;
  padding: 4px 0 0; border-top: 1px dotted var(--border, #e4e7ed);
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
