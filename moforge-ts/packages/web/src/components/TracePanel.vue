<template>
  <div class="trace-panel">
    <!-- 头部两行：第一行 标题/轮数；第二行 查询条件（筛选 / 展开·收起全部 / 清空）——#轨迹布局 -->
    <div class="tp-header">
      <span class="tp-title">Agent 执行轨迹（内部调用链）</span>
      <span class="tp-count">{{ visibleTraceCount }} / {{ totalRounds }} 轮</span>
    </div>
    <!-- #轨迹布局：查询条件独立成行，不再与「内部调用链」标题挤同一行 -->
    <div class="tp-toolbar">
        <el-select v-model="kindFilter" size="small" class="tp-filter" :disabled="viewMode === 'steps'">
          <el-option label="全部" value="all" />
          <el-option label="用户" value="user" />
          <el-option label="上下文" value="context" />
          <el-option label="请求" value="llm_request" />
          <el-option label="响应" value="llm_response" />
          <el-option label="工具" value="tool" />
        </el-select>
        <!-- 视图切换：调试视图（内部调用链）/ 步骤视图（叙事模式） -->
        <div class="tp-view-toggle">
          <button :class="{ active: viewMode === 'debug' }" @click="viewMode = 'debug'">调试视图</button>
          <button :class="{ active: viewMode === 'steps' }" @click="viewMode = 'steps'">步骤视图</button>
        </div>
        <button v-if="viewMode === 'debug'" class="tp-btn" title="展开全部轮次与节点" @click="expandAll">展开全部</button>
        <button class="tp-btn" title="收起全部轮次与节点" @click="collapseAll">收起全部</button>
        <!-- #146：手动刷新当前会话轨迹（重新拉取回放） -->
        <button class="tp-btn" title="刷新当前会话轨迹（重新从服务端拉取）" @click="refreshTrace">刷新</button>
        <button class="tp-btn" title="清空本会话本地轨迹（不影响后端落库）" @click="clearLocal">清空</button>
    </div>

    <!-- 图例（仅调试视图） -->
    <div v-if="viewMode === 'debug'" class="tp-legend">
      <span class="tp-tag tag-context">上下文</span>
      <span class="tp-tag tag-user">用户</span>
      <span class="tp-tag tag-llm_request">请求</span>
      <span class="tp-tag tag-llm_response">响应</span>
      <span class="tp-tag tag-tool">工具</span>
      <span class="tp-tag tag-fail">失败</span>
    </div>

    <!-- 本会话汇总（§7.4） -->
    <div v-if="allTraces.length" class="tp-session-stat">
      轮次 {{ sessionStat.rounds }} · 工具 {{ sessionStat.toolCalls }} 次 ·
      token 输入 {{ sessionStat.prompt }} / 输出 {{ sessionStat.completion }} / 合计 {{ sessionStat.total }}<template v-if="sessionStat.cache"> · 缓存命中 {{ sessionStat.cache }}</template>
    </div>

    <!-- 轨迹体（滚动区）：包一层不滚动的定位祖先 .tp-body-wrap，跳顶/跳底按钮相对它定位（固定可视、不随内容滚动） -->
    <div class="tp-body-wrap">
    <div ref="bodyRef" class="tp-body" @scroll="onScroll">
      <div v-if="groups.length === 0" class="tp-empty">
        {{ allTraces.length === 0 ? "暂无轨迹，运行任务后将实时记录 Agent 循环" : "无该类型的轨迹" }}
      </div>

      <div
        v-for="g in groups"
        :key="g.key"
        class="tp-group"
        :class="{ open: isGroupOpen(g.key) }"
      >
        <!-- 组头：本轮用户提问（点击展开/折叠该轮轨迹）。round 有效才显示 #N 角标，避免出现「第0轮」占位 -->
        <div class="tp-group-head" @click="toggleGroup(g.key)">
          <span class="tp-group-caret">{{ isGroupOpen(g.key) ? '▾' : '▸' }}</span>
          <span v-if="!g.isHistory" class="tp-group-turn">#{{ g.round }}</span>
          <span class="tp-group-q" :title="g.question">{{ g.question }}</span>
          <span v-if="g.lastTs" class="tp-group-time">{{ fmtTime(g.lastTs, g.day) }}</span>
          <span class="tp-group-count">{{ g.count }}</span>
        </div>

        <!-- 组内：树状节点，每个节点对应一条日志记录（上下文 / 调用 / 游离工具） -->
        <div v-if="isGroupOpen(g.key)" class="tp-group-body">
          <!-- #162：明细懒加载占位——组头已在，但该轮明细尚未取回 -->
          <div v-if="isRoundDetailLoading(sessionId, g.key) && g.nodes.length === 0" class="tp-node">
            <div class="tp-node-head"><span class="tp-badge">加载中…</span></div>
          </div>

          <!-- 步骤视图（叙事模式）：深度思考 / 操作执行 两级步骤，技术明细收进展开内容 -->
          <template v-if="viewMode === 'steps'">
            <div
              v-for="s in stepsOf(g)"
              :key="s.id"
              class="tp-step"
              :class="`step-${s.type}`"
            >
              <div class="tp-step-head" @click="toggleStep(s.id)">
                <span class="tp-step-ico">{{ s.type === "think" ? "◈" : s.type === "qa" ? "◇" : "✎" }}</span>
                <span class="tp-step-title">{{ s.title }}</span>
                <span class="tp-step-meta">{{ s.meta }}</span>
                <span v-if="s.running" class="tp-step-dots"><i></i><i></i><i></i></span>
                <span class="tp-chevron" :class="{ open: isStepOpen(s.id) }">▸</span>
              </div>
              <div v-if="isStepOpen(s.id)" class="tp-step-body">
                <!-- 深度思考：模型调用与本轮推理正文 -->
                <template v-if="s.type === 'think'">
                  <div class="tp-step-llm">
                    <div v-if="s.model || s.tok" class="tp-meta">
                      {{ [s.model, s.tok].filter(Boolean).join(" · ") }}
                    </div>
                    <div v-if="s.text" class="tp-pre">{{ s.text }}</div>
                    <div v-else class="tp-noresp">（本轮无正文输出）</div>
                  </div>
                </template>
                <!-- 交互式问答：问题与用户回答成对展示 -->
                <template v-else-if="s.type === 'qa'">
                  <div v-if="s.question" class="tp-qa-q"><span class="tp-qa-label">问题</span>{{ s.question }}</div>
                  <div v-if="s.answer" class="tp-qa-a"><span class="tp-qa-label">你的回答</span>{{ s.answer }}</div>
                </template>
                <!-- 操作执行：本次行动作涉及的工具，明细收开展开 -->
                <template v-else>
                  <div v-for="(t, ti) in s.tools" :key="ti" class="tp-sub">
                    <div class="tp-sub-head">
                      <span class="tp-badge tag-tool tool-cat" :class="toolToneClass(t)">{{ toolCategoryOf(t) }}</span>
                      <b :class="t.success === false ? 'tp-fail' : 'tp-ok'">{{ t.toolName }}</b>
                      <span v-if="t.toolAction" class="tp-tool-action">{{ t.toolAction }}</span>
                      <span v-if="t.durationMs != null" class="tp-meta">{{ t.durationMs }}ms</span>
                      <span v-if="t.success === false" class="tp-fail"> · 失败</span>
                    </div>
                    <pre v-if="t.params" class="tp-pre sm">{{ t.params }}</pre>
                    <pre v-if="t.result" class="tp-pre sm">{{ t.result }}</pre>
                  </div>
                </template>
              </div>
            </div>
            <!-- 其他信息 / 费用信息：与深度思考同层级的折叠条目（默认收起，点击展开） -->
            <div class="tp-meta-fold">
              <details>
                <summary>其他信息</summary>
                <div class="tp-meta-body">
                  <div v-if="metaOf(g).model" class="tp-meta-row"><span>模型</span><b>{{ metaOf(g).model }}</b></div>
                  <div v-if="metaOf(g).time" class="tp-meta-row"><span>时间</span><b>{{ metaOf(g).time }}</b></div>
                  <div v-if="metaOf(g).url" class="tp-meta-row"><span>请求地址</span><b class="tp-meta-url">{{ metaOf(g).url }}</b></div>
                  <div class="tp-meta-row"><span>工具调用</span><b>{{ metaOf(g).tools }} 次</b></div>
                  <div v-if="metaOf(g).finishReason" class="tp-meta-row"><span>结束原因</span><b>{{ metaOf(g).finishReason }}</b></div>
                </div>
              </details>
              <details>
                <summary>费用信息</summary>
                <div class="tp-meta-body">
                  <div v-if="metaOf(g).tokens" class="tp-meta-row"><span>输入 / 输出</span><b>{{ formatTokens(metaOf(g).tokens.prompt) }} / {{ formatTokens(metaOf(g).tokens.completion) }}</b></div>
                  <div v-if="metaOf(g).tokens" class="tp-meta-row"><span>合计</span><b>{{ formatTokens(metaOf(g).tokens.total) }}</b></div>
                  <div v-if="metaOf(g).tokens?.cache" class="tp-meta-row"><span>缓存命中</span><b>{{ formatTokens(metaOf(g).tokens.cache) }}</b></div>
                  <div v-if="metaOf(g).tokens?.estimated" class="tp-meta-row"><span>口径</span><b>字符估算（Provider 未回传实测）</b></div>
                  <div v-else-if="metaOf(g).tokens" class="tp-meta-row"><span>口径</span><b>Provider 实测</b></div>
                </div>
              </details>
            </div>
          </template>

          <!-- 调试视图（内部调用链）：原有树状节点 -->
          <template v-else>
          <!-- 用户提问节点（Q6 修复：此前仅组头截断展示，轨迹体不可见本轮用户原始提问） -->
          <div
            v-if="g.userText && (kindFilter === 'all' || kindFilter === 'user')"
            class="tp-node usr"
          >
            <div class="tp-node-head">
              <span class="tp-badge tag-user">用户</span>
              <span class="tp-user-q">{{ g.userText }}</span>
            </div>
          </div>
          <!-- #130：Agent 执行过程默认收起（调用/工具/上下文过程节点），结论正文在下方正常展示 -->
          <div class="tp-proc-bar" @click="procToggle(g.key)">
            <span class="tp-badge tag-tool">执行过程</span>
            <span class="tp-meta">模型调用 {{ processStatOf(g).calls }} 次 · 工具 {{ processStatOf(g).tools }} 次</span>
            <span class="tp-proc-hint">{{ procOpen(g.key) ? "点击收起" : "点击展开" }}</span>
            <span class="tp-chevron" :class="{ open: procOpen(g.key) }">▸</span>
          </div>
          <div v-if="procOpen(g.key)" class="tp-proc-body">
          <template v-for="(n, idx) in g.nodes" :key="idx">
            <!-- 上下文节点 -->
            <div v-if="n.kind === 'context'" class="tp-node ctx">
              <div class="tp-node-head" @click="toggleNode(g.round, idx)">
                <span class="tp-badge tag-context">上下文</span>
                <span class="tp-meta">对话召回 {{ n.entry.memoryCount ?? 0 }} · 近期 {{ n.entry.recentCount ?? 0 }}</span>
                <span class="tp-time">{{ fmtTime(n.entry.ts, n.entry.day) }}</span>
                <span class="tp-chevron" :class="{ open: isNodeOpen(g.round, idx) }">▸</span>
              </div>
              <div v-if="isNodeOpen(g.round, idx)" class="tp-node-detail">
                <pre v-if="n.entry.systemPromptPreview" class="tp-pre">{{ n.entry.systemPromptPreview }}</pre>
                <div v-if="n.entry.tokenBreakdown" class="tp-kv">
                  <span>token 拆解：近期 {{ n.entry.tokenBreakdown.recentMessages }} · 对话召回 {{ n.entry.tokenBreakdown.memoryTurns }} · 系统词 {{ n.entry.tokenBreakdown.systemPrompt }} · 主题 {{ n.entry.tokenBreakdown.topicSummaries }} · 当前 {{ n.entry.tokenBreakdown.currentMessage }} · 合计 {{ n.entry.tokenBreakdown.total }}</span>
                </div>
              </div>
            </div>

            <!-- 游离工具节点（不属于任何请求/响应对） -->
            <div v-else-if="n.kind === 'tool'" class="tp-node tl">
              <div class="tp-node-head" @click="toggleNode(g.round, idx)">
                <span class="tp-badge tag-tool tool-cat" :class="toolToneClass(n.entry)">{{ toolCategoryOf(n.entry) }}</span>
                <b :class="n.entry.success === false ? 'tp-fail' : 'tp-ok'">{{ n.entry.toolName }}</b>
                <span v-if="n.entry.toolAction" class="tp-tool-action">{{ n.entry.toolAction }}</span>
                <span v-if="n.entry.durationMs != null" class="tp-meta">{{ n.entry.durationMs }}ms</span>
                <span class="tp-time">{{ fmtTime(n.entry.ts, n.entry.day) }}</span>
                <span class="tp-chevron" :class="{ open: isNodeOpen(g.round, idx) }">▸</span>
              </div>
              <div v-if="isNodeOpen(g.round, idx)" class="tp-node-detail">
                <pre v-if="n.entry.params" class="tp-pre sm">{{ n.entry.params }}</pre>
                <pre v-if="n.entry.result" class="tp-pre sm">{{ n.entry.result }}</pre>
              </div>
            </div>

            <!-- 调用节点：请求 + 响应 + 期间工具 合并为一棵子树 -->
            <div v-else class="tp-node call" :class="{ failed: isCallFailed(n) }">
              <div class="tp-node-head" @click="toggleNode(g.round, idx)">
                <template v-if="n.tools.length">
                  <!-- #129：工具为主角——头部显示本轮工具 chips 汇总，token/模型信息弱化为尾部小字 -->
                  <span class="tp-badge tag-tool">工具</span>
                  <span class="tp-tools-chips">
                    <span v-for="ts in toolsSummaryOf(n)" :key="ts.name" class="tp-tool-chip">{{ ts.name }}<i v-if="ts.count > 1"> ×{{ ts.count }}</i></span>
                  </span>
                  <span v-if="isCallFailed(n)" class="tp-badge tag-fail">失败</span>
                  <span class="tp-meta tp-meta-sub">{{ n.request?.model || "" }}<template v-if="n.response?.tokenUsage"> · tok {{ n.response.tokenUsage.total }}</template></span>
                </template>
                <template v-else>
                  <span class="tp-badge tag-llm_request">调用</span><span v-if="n.response" class="tp-badge" :class="isCallFailed(n) ? 'tag-fail' : 'tag-llm_response'">{{ isCallFailed(n) ? '失败' : '有结果' }}</span><span v-else class="tp-badge tag-fail">无结果</span>
                  <span v-if="n.request" class="tp-meta">{{ n.request.model }} · 工具 {{ n.request.toolsCount ?? 0 }} 个</span>
                  <span v-if="n.response" class="tp-meta">
                    {{ n.response.finishReason }}
                                      <span v-if="n.response.tokenUsage"> · tok {{ n.response.tokenUsage.prompt }}+{{ n.response.tokenUsage.completion }}={{ n.response.tokenUsage.total }}<template v-if="n.response.tokenUsage.cache"> · 缓存 {{ n.response.tokenUsage.cache }}</template><template v-if="n.response.tokenUsage.estimated"> · 估算</template></span>
                    <span v-if="n.response.toolCallsCount"> · 工具调用 {{ n.response.toolCallsCount }}</span>
                  </span>
                  <span v-if="n.request && !n.response && n.tools.length === 0" class="tp-meta tp-fail">（无响应）</span>
                  <span v-if="isCallFailed(n)" class="tp-badge tag-fail">失败</span>
                </template>
                <span class="tp-time">{{ fmtTime(n.request?.ts || n.response?.ts || '', n.request?.day || n.response?.day) }}</span>
                <span class="tp-chevron" :class="{ open: isNodeOpen(g.round, idx) }">▸</span>
              </div>
              <div v-if="isNodeOpen(g.round, idx)" class="tp-node-detail">
                <!-- #129：工具处理提到最前（先工具，后请求/响应细节） -->
                <!-- 工具们 -->
                <div v-for="(t, ti) in n.tools" :key="'t' + ti" class="tp-sub">
                  <div class="tp-sub-head">
                    <span class="tp-badge tag-tool tool-cat" :class="toolToneClass(t)">{{ toolCategoryOf(t) }}</span>
                    <b :class="t.success === false ? 'tp-fail' : 'tp-ok'">{{ t.toolName }}</b>
                    <span v-if="t.toolAction" class="tp-tool-action">{{ t.toolAction }}</span>
                    <span v-if="t.durationMs != null" class="tp-meta">{{ t.durationMs }}ms</span>
                    <span v-if="t.success === false" class="tp-fail"> · 失败</span>
                  </div>
                  <pre v-if="t.params" class="tp-pre sm">{{ t.params }}</pre>
                  <pre v-if="t.result" class="tp-pre sm">{{ t.result }}</pre>
                </div>
                <!-- 请求 -->
                <div v-if="n.request" class="tp-sub">
                  <div class="tp-sub-head"><span class="tp-badge tag-llm_request">请求</span></div>
                  <!-- Q6b 修复：区分 method / url / headers / body，而非一整块脱敏 messages -->
                  <div v-if="n.request.requestMeta" class="tp-reqmeta">
                    <div class="tp-req-line">
                      <span class="tp-req-method">{{ n.request.requestMeta.method }}</span>
                      <code class="tp-req-url">{{ n.request.requestMeta.url }}</code>
                    </div>
                    <details v-if="n.request.requestMeta.headers" class="tp-req-details">
                      <summary>请求头 Headers（脱敏）</summary>
                      <pre class="tp-pre sm">{{ formatHeaders(n.request.requestMeta.headers) }}</pre>
                    </details>
                  <details v-if="n.request.requestMeta.bodyPreview" class="tp-req-details">
                    <summary>请求体 Body（JSON，脱敏）
                      <button class="tp-detail-btn" title="弹窗查看完整请求体" @click.stop="openBodyDialog('请求体 Body', n.request!.requestMeta!.bodyPreview!, true)">弹窗查看</button>
                    </summary>
                    <pre class="tp-pre sm">{{ n.request.requestMeta.bodyPreview }}</pre>
                  </details>
                  </div>
                  <details v-if="n.request.promptPreview" class="tp-req-details">
                    <summary>消息体预览（messages 截断）</summary>
                    <pre class="tp-pre sm">{{ n.request.promptPreview }}</pre>
                  </details>
                </div>
                <!-- 响应（含失败场景：finishReason=error 带 error 原文） -->
                <div v-if="n.response" class="tp-sub">
                  <div class="tp-sub-head">
                    <span class="tp-badge tag-llm_response">响应</span>
                    <span v-if="isCallFailed(n)" class="tp-fail">调用失败</span>
                  </div>
                  <div v-if="n.response.tokenUsage" class="tp-token-line">token：输入 {{ n.response.tokenUsage.prompt }} · 输出 {{ n.response.tokenUsage.completion }} · 合计 {{ n.response.tokenUsage.total }}<template v-if="n.response.tokenUsage.cache"> · 缓存命中 {{ n.response.tokenUsage.cache }}</template><template v-if="n.response.tokenUsage.estimated"> · 估算（Provider 未回传真实用量）</template></div>
                  <div v-else class="tp-noresp">（本次响应未返回 token 用量）</div>
                  <pre v-if="n.response.error" class="tp-pre tp-err">{{ n.response.error }}</pre>
                  <!-- #134：过程流中的正文折叠（结论段已唯一展示全文，避免展开后同一正文出现两份） -->
                  <details v-else-if="n.response.completionPreview" class="tp-req-details">
                    <summary>正文预览（完整结论见下方「回复」）
                      <button class="tp-detail-btn" title="弹窗查看模型输出全文" @click.stop="openBodyDialog('模型输出', n.response!.completionPreview!, false)">弹窗查看</button>
                    </summary>
                    <pre class="tp-pre">{{ n.response.completionPreview }}</pre>
                  </details>
                  <!-- 工具调用轮次模型无正文：旧回放数据缺 completionPreview，给出可读兜底，避免「响应」节点空内容 -->
                  <div v-else class="tp-noresp">
                    （本轮无正文输出{{ n.response.toolCallsCount ? `，模型请求调用 ${n.response.toolCallsCount} 个工具` : "" }}）
                  </div>
                </div>
              </div>
            </div>
          </template>
          </div>
          <!-- #130：本轮最终回复正文（正常展示，不随执行过程收起） -->
          <div v-if="finalAnswerOf(g)" class="tp-node ans">
            <div class="tp-node-head">
              <span class="tp-badge tag-llm_response">回复</span>
              <span class="tp-meta">Agent 本轮结论</span>
              <span class="tp-time">{{ fmtTime(finalAnswerOf(g)!.ts, finalAnswerOf(g)!.day) }}</span>
            </div>
            <pre class="tp-pre">{{ finalAnswerOf(g)!.text }}</pre>
          </div>
          </template>
        </div>
      </div>
      <div v-if="visibleTraceCount < totalRounds" class="tp-loadmore">
        <button class="tp-btn" @click="loadMoreTrace">加载更多轮次（已显示 {{ visibleTraceCount }} / {{ totalRounds }}）</button>
      </div>
    </div>

      <!-- 跳顶/跳底按钮（§4.13，与对话区一致）：相对 .tp-body-wrap 绝对定位，固定可视不随内容滚动 -->
      <transition name="tp-fade">
        <div v-if="showJumpTop" class="tp-jump-btn tp-jump-top" @click="jumpToTop" title="跳到顶部">▲</div>
      </transition>
      <transition name="tp-fade">
        <div v-if="showJumpBottom" class="tp-jump-btn tp-jump-bottom" @click="jumpToBottom" title="跳到底部 (Ctrl+End)">
          <el-icon><Bottom /></el-icon>
        </div>
      </transition>
    </div>

    <!-- 弹窗查看：请求体 / 模型输出全文（JSON 自动格式化） -->
    <el-dialog v-model="bodyDialog" :title="bodyDialogTitle" width="70%" top="6vh" append-to-body>
      <pre class="tp-dialog-pre">{{ bodyDialogText }}</pre>
    </el-dialog>
  </div>
</template>

<script setup lang="ts">
import { onMounted, ref, computed, reactive, watch, nextTick } from "vue";
import type { TraceEntry } from "@moforge/core";
import { traceBySession, getTraces, clearTrace, loadTraceRounds, ensureRoundDetail, getRoundHeaders, headerKey, isRoundDetailLoading } from "../composables/traceStore";import type { TraceRoundHeader } from "../composables/traceStore";
import { useSessionStore } from "../stores/session";
import { useChatStore } from "../stores/chat";
import { useSettingsStore } from "../stores/settings";
import { formatTokens } from "../config/modelCatalog";

const sessionStore = useSessionStore();
const chatStore = useChatStore();
const settingsStore = useSettingsStore();
const kindFilter = ref("all");
const bodyRef = ref<HTMLElement | null>(null);

// 视图模式：debug = 内部调用链（原有调试视图）；steps = 叙事步骤视图
const viewMode = ref<"debug" | "steps">("debug");

// 切到步骤视图时重置类型筛选（筛选只对调试视图有意义，避免中断步骤被隐藏）
watch(viewMode, (m) => {
  if (m === "steps") kindFilter.value = "all";
});

// 展开态：默认全部收起（用户反馈 #4）
const groupExpanded = reactive<Record<number, boolean>>({});
const nodeExpanded = reactive<Record<string, boolean>>({});

const sessionId = computed(() => sessionStore.activeSessionId || "");
const allTraces = computed<TraceEntry[]>(() => getTraces(sessionId.value));

/** 该会话用户消息列表（用于取每轮提问文本作组头） */
const userQuestions = computed(() =>
  chatStore.messages
    .filter((m) => m.role === "user")
    .map((m) => (typeof m.content === "string" ? m.content : ""))
    .filter(Boolean),
);

// 先按筛选裁剪，再按 round（第几轮用户对话）分组
const filteredEntries = computed<TraceEntry[]>(() => {
  if (kindFilter.value === "all") return allTraces.value;
  return allTraces.value.filter((e) => e.kind === kindFilter.value);
});

interface GroupNodeCtx { kind: "context"; entry: TraceEntry; }
interface GroupNodeTool { kind: "tool"; entry: TraceEntry; }
interface GroupNodeCall { kind: "call"; request: TraceEntry | null; response: TraceEntry | null; tools: TraceEntry[]; }
interface GroupNodeInterrupt { kind: "interrupt"; entry: TraceEntry; }
type GroupNode = GroupNodeCtx | GroupNodeTool | GroupNodeCall | GroupNodeInterrupt;

/** 调用节点是否失败：响应 finishReason=error 或带 error 原文（LLM 调用抛错场景，如 API 访问被拒绝）。 */
function isCallFailed(n: GroupNode): boolean {
  if (n.kind !== "call" || !n.response) return false;
  return n.response.finishReason === "error" || !!n.response.error;
}

interface TraceGroup {
  key: string;
  round: number;
  isHistory: boolean;
  question: string;
  /** 本轮用户真实提问全文（Q6 修复：作为轨迹体首个节点展示，组头仍用 CSS 截断） */
  userText?: string;
  count: number;
  lastTs?: string;
  /** #104/#106：本组日期（优先用持久化 day 字段），用于组头时间展示 */
  day?: string;
  nodes: GroupNode[];
}

/** 取组头提问文本：优先用第 round 轮用户消息原文；缺失时回退首条请求/上下文预览；都不存在则用「历史轨迹/用户对话 #N」。 */
function questionFor(round: number, entries: TraceEntry[]): { text: string; real: boolean } {
  // 优先用 core 随轨迹下发的本轮真实提问（userQuestion），彻底避免把脱敏后的
  // promptPreview / 系统提示 JSON 当组头渲染（问题2）。
  const eq = entries.find((e) => e.userQuestion && e.userQuestion.trim());
  if (eq?.userQuestion) {
    return { text: eq.userQuestion.trim(), real: true };
  }
  // 次级回退：本会话第 round 条用户消息原文
  if (round > 0 && userQuestions.value[round - 1]) {
    const q = userQuestions.value[round - 1].trim();
    if (q) return { text: q, real: true };
  }
  // 兜底：取不到合适提问时交给组头回退为「用户对话 #N」（绝不渲染 raw JSON）。
  return { text: "", real: false };
}

const groups = computed<TraceGroup[]>(() => {
  // #162 两层加载：组的**清单**来自后端聚合的轮次组头（含未展开、明细未加载的轮次），
  // 明细（nodes）只在已展开/已拉取时由本地缓冲附着。旧实现从明细反推分组，
  // 于是「没加载明细的轮次」在列表里彻底消失——这正是刷新后看不到前几日轨迹的根因。
  const headers = getRoundHeaders(sessionId.value);
  const visibleHeaders = headers.slice(0, visibleTraceCount.value);
  const visibleKeys = new Set(visibleHeaders.map((h) => h.key));
  const byKey = new Map<string, TraceEntry[]>();
  for (const e of filteredEntries.value) {
    const k = headerKey(e);
    if (!visibleKeys.has(k)) continue;
    const arr = byKey.get(k);
    if (arr) arr.push(e);
    else byKey.set(k, [e]);
  }

  /** 该轮在当前筛选下的条目数：全部用 total，按 kind 用 byKind，user 用是否有提问文本 */
  const countOf = (h: TraceRoundHeader): number => {
    if (kindFilter.value === "all") return h.total;
    if (kindFilter.value === "user") return h.question ? 1 : 0;
    return h.byKind[kindFilter.value] || 0;
  };

  const out: TraceGroup[] = [];
  for (const h of visibleHeaders) {
    const count = countOf(h);
    if (count <= 0) continue;
    const entries = byKey.get(h.key) || [];
    // 构建树状节点：按发生顺序展开每条日志记录；连续的 request→response→tool 合并为「调用」子树（用户反馈 #3）
    const nodes: GroupNode[] = [];
    let cur: GroupNodeCall | null = null;
    for (const e of entries) {
      if (e.kind === "context") {
        nodes.push({ kind: "context", entry: e });
        cur = null;
      } else if (e.kind === "interrupt") {
        // 交互式问答：与深度思考/操作执行同层的独立节点
        nodes.push({ kind: "interrupt", entry: e });
        cur = null;
      } else if (e.kind === "llm_request") {
        cur = { kind: "call", request: e, response: null, tools: [] };
        nodes.push(cur);
      } else if (e.kind === "llm_response") {
        if (cur) cur.response = e;
        else nodes.push({ kind: "call", request: null, response: e, tools: [] });
        cur = null;
      } else if (e.kind === "tool") {
        if (cur) cur.tools.push(e);
        else nodes.push({ kind: "tool", entry: e });
      }
    }
    // 组头提问文本：优先用聚合回来的 userQuestion，其次回退明细/用户消息（老数据无 userQuestion 时）
    const qr = h.question ? { text: h.question, real: true } : questionFor(h.round, entries);
    const question = qr.real ? qr.text : (h.round > 0 ? `用户对话 #${h.round}` : "历史轨迹");
    out.push({
      key: h.key,
      round: h.round,
      isHistory: h.round === 0,
      question,
      userText: qr.real ? qr.text : undefined,
      count,
      lastTs: h.lastTs,
      day: h.day,
      nodes,
    });
  }
  // 问题3：按组内最新时间戳倒序，保证最新一次对话永远在顶部（round 数值不可靠，不等于时间序）
  out.sort((a, b) => (b.lastTs || "").localeCompare(a.lastTs || ""));
  return out;
});

const groupCount = computed(() => groups.value.length);
const historyTraceLimit = computed(() => settingsStore.settings.historyTraceLimit || 30);
const totalRounds = computed(() => getRoundHeaders(sessionId.value).length);
const traceLoadMore = ref(1);
const visibleTraceCount = computed(() =>
  Math.min(historyTraceLimit.value * traceLoadMore.value, totalRounds.value),
);

/** 本会话汇总（§7.4）：轮次 / 工具次数 / token 输入·输出·合计（由各 llm_response 的层1 tokenUsage 累加） */
const sessionStat = computed(() => {
  // #162：token / 工具次数改由组头聚合累加。旧实现遍历 allTraces（只有已加载明细），
  // 叠加「最旧 1000 条」截断后统计长期偏小；组头由 SQL 全量聚合，口径才正确。
  let prompt = 0;
  let completion = 0;
  let cache = 0;
  let toolCalls = 0;
  for (const h of getRoundHeaders(sessionId.value)) {
    prompt += h.tokens.prompt;
    completion += h.tokens.completion;
    cache += h.tokens.cache;
    toolCalls += h.tools;
  }
  const roundCount = groups.value.length;
  return { prompt, completion, total: prompt + completion, cache, toolCalls, rounds: roundCount };
});

function isGroupOpen(key: string): boolean {
  return key in groupExpanded ? groupExpanded[key] : false;
}
function toggleGroup(key: string) {
  const next = !isGroupOpen(key);
  groupExpanded[key] = next;
  // #162 第二层：首次展开才拉该轮明细（同轮重复展开不重拉，见 ensureRoundDetail）
  if (next) {
    const h = getRoundHeaders(sessionId.value).find((x) => x.key === key);
    if (h) void ensureRoundDetail(sessionId.value, h);
  }
}
/** #129：调用节点头部的本轮工具汇总（工具名 → 次数），工具为主角的展示数据源 */
function toolsSummaryOf(n: { tools: Array<{ toolName: string }> }): Array<{ name: string; count: number }> {
  const map = new Map<string, number>();
  for (const t of n.tools) map.set(t.toolName, (map.get(t.toolName) || 0) + 1);
  return Array.from(map.entries()).map(([name, count]) => ({ name, count }));
}
function nodeKey(round: number, idx: number): string {
  return `${round}:${idx}`;
}
function isNodeOpen(round: number, idx: number): boolean {
  const k = nodeKey(round, idx);
  return k in nodeExpanded ? nodeExpanded[k] : false;
}
function toggleNode(round: number, idx: number) {
  const k = nodeKey(round, idx);
  nodeExpanded[k] = !isNodeOpen(round, idx);
}

/** 展开全部轮次与节点（用户反馈 #5） */
/** #130：轮内「Agent 执行过程」折叠状态（默认收起；展开全部/收起全部联动） */
const procExpanded = reactive<Record<string, boolean>>({});
function procOpen(key: string): boolean {
  // #138b：默认展开（用户反馈工具调用直接可见，不默认收起）；手动收起后按轮记住
  return key in procExpanded ? procExpanded[key] : true;
}
function procToggle(key: string) {
  procExpanded[key] = !procOpen(key);
}
/** #130：轮内执行过程统计（调用数 / 工具次数），折叠条摘要用 */
function processStatOf(g: TraceGroup): { calls: number; tools: number } {
  let calls = 0;
  let tools = 0;
  for (const n of g.nodes) {
    if (n.kind === "call") {
      calls++;
      tools += n.tools.length;
    } else if (n.kind === "tool") {
      tools++;
    }
  }
  return { calls, tools };
}
/** #130：本轮最终回复正文（最后一个含正文的响应），用于结论段正常展示 */
function finalAnswerOf(g: TraceGroup): { text: string; ts: string; day?: string } | null {
  for (let i = g.nodes.length - 1; i >= 0; i--) {
    const n = g.nodes[i];
    if (n.kind === "call" && n.response?.completionPreview) {
      return { text: n.response.completionPreview, ts: n.response.ts, day: n.response.day };
    }
  }
  return null;
}

// ---- 步骤视图（叙事模式）----
/**
 * 把调试树（request→response→tools）折叠成「深度思考 / 操作执行」两级叙事步骤。
 * 每个 call 节点产出：1 个思考步骤（模型调用 + 本轮正文）+ 1 个操作步骤（该次调用的全部工具）。
 * 游离工具节点各自成操作步骤。运行中（最新轮次且该 call 无响应）显示动画态。
 */
const stepOpen = reactive<Record<string, boolean>>({});

/** 步骤展开态查询（stepOpen 是响应式对象，模板不能直接当函数调用） */
function isStepOpen(id: string): boolean {
  return stepOpen[id] === true;
}

function toggleStep(id: string): void {
  stepOpen[id] = !stepOpen[id];
}

/** 毫秒友好化：>=1s 显示「X.X 秒」，否则原样 ms */
function fmtMs(ms: number | null | undefined): string {
  if (ms == null || Number.isNaN(ms) || ms < 0) return "";
  return ms >= 1000 ? `${(ms / 1000).toFixed(1)} 秒` : `${ms}ms`;
}

/** 思考步骤耗时：response.ts - request.ts（两个时间戳都可得时） */
function thinkDurationMs(req: TraceEntry | null, res: TraceEntry | null): number | null {
  if (!req?.ts || !res?.ts) return null;
  const a = new Date(req.ts).getTime();
  const b = new Date(res.ts).getTime();
  if (Number.isNaN(a) || Number.isNaN(b)) return null;
  return Math.max(0, b - a);
}

interface TraceStep {
  id: string;
  type: "think" | "action" | "qa";
  title: string;
  meta: string;
  model?: string;
  tok?: string;
  text?: string;
  question?: string;
  answer?: string;
  running: boolean;
  tools?: TraceEntry[];
}

function stepsOf(g: TraceGroup): TraceStep[] {
  const steps: TraceStep[] = [];
  // 组按最新在前排序：最新组即「正在进行」的轮次
  const isLive = groups.value[0]?.key === g.key;
  g.nodes.forEach((n, idx) => {
    if (n.kind === "call") {
      const req = n.request;
      const res = n.response;
      const running = isLive && !res;
      const dur = thinkDurationMs(req, res);
      const tok = res?.tokenUsage?.total;
      steps.push({
        id: `${g.key}:think:${idx}`,
        type: "think",
        title: "深度思考",
        meta: [
          fmtMs(dur),
          req?.model,
          tok ? `tok ${tok}` : "",
        ].filter(Boolean).join(" · "),
        model: req?.model,
        tok: tok ? `tok ${tok}` : undefined,
        text: res?.completionPreview,
        running,
      });
      const tools = n.tools;
      if (tools.length > 0) {
        const totalMs = tools.reduce((s, t) => s + (t.durationMs || 0), 0);
        steps.push({
          id: `${g.key}:action:${idx}`,
          type: "action",
          title: `操作执行 · ${tools.length} 个操作`,
          meta: fmtMs(totalMs || null),
          running,
          tools,
        });
      }
      } else if (n.kind === "tool") {
      const t = n.entry;
      steps.push({
        id: `${g.key}:action:${idx}`,
        type: "action",
        title: "操作执行 · 1 个操作",
        meta: fmtMs(t.durationMs ?? null),
        running: false,
        tools: [t],
      });
    } else if (n.kind === "interrupt") {
      // 交互式问答：与深度思考/操作执行同层级的叙事步骤
      const e = n.entry;
      steps.push({
        id: `${g.key}:qa:${idx}`,
        type: "qa",
        title: `交互式问答 · ${e.total ?? 1} 个问题`,
        meta: fmtTime(e.ts, e.day),
        question: e.question,
        answer: e.answer,
        running: false,
      });
    }
  });
  return steps;
}

// ---- 步骤视图元数据折叠（其他信息 / 费用信息）----
interface RoundTokens { prompt: number; completion: number; total: number; cache?: number; estimated?: boolean }
interface RoundMeta {
  model: string;
  time: string;
  url: string;
  tools: number;
  finishReason: string;
  tokens: RoundTokens | null;
}

const FINISH_REASON_LABEL: Record<string, string> = {
  tool_calls: "调用工具",
  stop: "正常结束",
  length: "长度截断",
  error: "调用失败",
};

/** 聚合一轮的元数据：模型 / 时间 / 请求地址 / 工具调用 / 结束原因 / token 明细 */
function metaOf(g: TraceGroup): RoundMeta {
  const meta: RoundMeta = { model: "", time: "", url: "", tools: 0, finishReason: "", tokens: null };
  for (const n of g.nodes) {
    if (n.kind === "call") {
      if (!meta.model && n.request?.model) meta.model = String(n.request.model);
      if (!meta.time && n.request?.ts) meta.time = fmtTime(n.request.ts, n.request.day);
      if (!meta.url && n.request?.requestMeta?.url) meta.url = String(n.request.requestMeta.url);
      if (!meta.finishReason && n.response?.finishReason) {
      meta.finishReason = FINISH_REASON_LABEL[String(n.response.finishReason)] || String(n.response.finishReason);
      if (n.response.finishReason === "error") meta.finishReason = "调用失败";
      }
    }
    if (n.kind === "call" && n.response?.tokenUsage) {
      meta.tokens = {
        prompt: n.response.tokenUsage.prompt ?? 0,
        completion: n.response.tokenUsage.completion ?? 0,
        total: n.response.tokenUsage.total ?? 0,
        cache: n.response.tokenUsage.cache,
        estimated: !!n.response.tokenUsage.estimated,
      };
    }
    if (n.kind === "tool") meta.tools += 1;
    else if (n.kind === "call") meta.tools += n.tools.length;
  }
  return meta;
}

// ---- 弹窗查看（请求体 / 模型输出全文）----
const bodyDialog = ref(false);
const bodyDialogTitle = ref("");
const bodyDialogText = ref("");

/** JSON 报文格式化（解析失败原样返回） */
function formatJson(raw: string): string {
  try {
    return JSON.stringify(JSON.parse(raw), null, 2);
  } catch {
    return raw;
  }
}

function openBodyDialog(title: string, raw: string, isJson: boolean): void {
  bodyDialogTitle.value = title;
  bodyDialogText.value = isJson ? formatJson(raw) : raw;
  bodyDialog.value = true;
}

function expandAll() {
  // #201 C：只展开组头、节点保持收起。此前对 267 轮逐个并发懒拉明细 + 展开全部节点，
  // 一次渲染上千 DOM，点「展开全部」明显卡住；明细改为点具体轮次时按需拉取。
  for (const g of groups.value) {
    groupExpanded[g.key] = true;
    procExpanded[g.key] = true;
  }
  // 步骤视图：展开全部步骤（明细仍收在各自展开内容里）
  for (const g of groups.value) {
    for (const s of stepsOf(g)) stepOpen[s.id] = true;
  }
  // 仅预取最近 3 轮（用户最可能要看的），其余等点击组头时再拉
  const headers = getRoundHeaders(sessionId.value);
  for (const g of groups.value.slice(0, 3)) {
    const h = headers.find((x) => x.key === g.key);
    if (h) void ensureRoundDetail(sessionId.value, h);
  }
}
/** 收起全部轮次与节点 */
function collapseAll() {
  for (const k of Object.keys(groupExpanded)) delete groupExpanded[k];
  for (const k of Object.keys(procExpanded)) delete procExpanded[k];
  for (const k of Object.keys(nodeExpanded)) delete nodeExpanded[k];
  for (const k of Object.keys(stepOpen)) delete stepOpen[k];
}

/** #146：手动刷新当前会话轨迹（重新拉取） */
let suppressJumpOnLoadMore = false;
function loadMoreTrace() {
  // #231/P08：翻历史时必须在 DOM 变高后恢复原锚点，否则新增轮次把内容往下推，
  // 观感上就是「往下拉却跳回最上面」。记录当前高度与位置并在 nextTick 后补偿。
  const el = bodyRef.value;
  const prevHeight = el?.scrollHeight ?? 0;
  const prevTop = el?.scrollTop ?? 0;
  suppressJumpOnLoadMore = true;
  traceLoadMore.value += 1;
  nextTick(() => {
    const node = bodyRef.value;
    if (node) {
      // #232 审核修正：本组件是**倒序**布局 —— 最新轮次在 DOM 顶部、最旧在底部。
      // 所以「加载更早的历史」是把条目追加到 **DOM 底部**（不是顶部）。
      // 内容在底部追加时，用户正在看的那一行本身不会移动；
      // +delta 的作用是让视口保持**贴底**（等价于「仍然停在最底部」），不打断阅读。
      const delta = node.scrollHeight - prevHeight;
      node.scrollTop = prevTop + (delta > 0 ? delta : 0);
    }
    // 标志在 DOM 更新后才清，避免与 groups.length watcher 竞争（#214 时序漏洞）
    suppressJumpOnLoadMore = false;
  });
}

function refreshTrace() {
  if (sessionId.value) loadTraceRounds(sessionId.value);
}

function clearLocal() {
  clearTrace(sessionId.value);
}

/** 将请求头对象格式化为 `Key: Value` 多行文本（Q6b：区分 header 与 body） */
function formatHeaders(headers?: Record<string, string>): string {
  if (!headers) return "";
  return Object.entries(headers)
    .map(([k, v]) => `${k}: ${v}`)
    .join("\n");
}

// #106：时间戳补日期——优先用 core 持久化的 day 字段（YYYY-MM-DD，随轨迹落库）作为日期基准，
// 兜底用 ts 推导；当天只给时分秒，同年非当天给「月-日 时:分:秒」，跨年给完整年月日。
// 关键：日期来自「持久化数据」而非客户端实时时钟，刷新/跨天后仍显示真实发生日期，不会变成「今天」。
function fmtTime(iso: string, day?: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const p = (n: number) => String(n).padStart(2, "0");
  const hms = `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
  const now = new Date();
  const base = day ? new Date(`${day}T00:00:00`) : d;
  const bd = Number.isNaN(base.getTime()) ? d : base;
  if (bd.getFullYear() !== now.getFullYear()) {
    return `${bd.getFullYear()}-${p(bd.getMonth() + 1)}-${p(bd.getDate())} ${hms}`;
  }
  if (bd.getMonth() !== now.getMonth() || bd.getDate() !== now.getDate()) {
    return `${p(bd.getMonth() + 1)}-${p(bd.getDate())} ${hms}`;
  }
  return hms;
}

// #103：工具分类标识——按 core 下发的 toolCategory 取语义色调徽标；老数据无该字段时按 toolName 本地兜底分类。
const CATEGORY_TONE: Record<string, string> = {
  "命令": "tone-command", "文件": "tone-file", "搜索": "tone-search", "网络": "tone-network",
  "代码": "tone-code", "Git": "tone-git", "任务": "tone-task", "偏好": "tone-preference",
  "知识库": "tone-rag", "浏览器": "tone-browser", "图像": "tone-image", "进程": "tone-process",
  "工程": "tone-engineering", "系统": "tone-system", "交互": "tone-interaction", "预览": "tone-preview",
  "工具": "tone-system",
};
const NAME_TO_CATEGORY: Record<string, string> = {
  bash: "命令", ask_user: "交互", browser_extract: "浏览器", apply_patch: "代码",
  write_files: "文件", read_file: "文件", write_file: "文件", edit_file: "文件",
  delete_file: "文件", list_files: "文件", image_info: "图像", image_describe: "图像",
  rag_search: "知识库", rag_index: "知识库", git_branch: "Git", git_push: "Git", git_status: "Git",
  git_diff: "Git", git_log: "Git", git_commit: "Git", user_preference: "偏好", task_create: "任务",
  task_update: "任务", grep: "搜索", glob: "搜索", env_check: "系统", preview: "预览",
  web_fetch: "网络", web_search: "网络", background_terminal: "进程", process_kill: "进程",
  process_list: "进程", build: "工程", install_deps: "工程", test: "工程", lint: "工程",
  typecheck: "工程", project_detect: "工程",
};
function toolCategoryOf(entry: any): string {
  return (entry && entry.toolCategory) || NAME_TO_CATEGORY[(entry && entry.toolName) || ""] || "工具";
}
function toolToneClass(entry: any): string {
  return CATEGORY_TONE[toolCategoryOf(entry)] || "tone-system";
}

// 跳顶/跳底（§4.13）
const showJumpTop = ref(false);
const showJumpBottom = ref(false);
const scrollLoadLock = ref(false);
function onScroll() {
  const el = bodyRef.value;
  if (!el) return;
  const distFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
  showJumpTop.value = el.scrollTop > 200;
  showJumpBottom.value = distFromBottom > 200;
  // #211：滚动接近底部自动加载更多轮次（infinite scroll），加锁防连发
  if (distFromBottom < 120 && visibleTraceCount.value < totalRounds.value && !scrollLoadLock.value) {
    scrollLoadLock.value = true;
    loadMoreTrace();
    setTimeout(() => { scrollLoadLock.value = false; }, 400);
  }
}
function jumpToTop() {
  bodyRef.value?.scrollTo({ top: 0, behavior: "smooth" });
}
function jumpToBottom() {
  const el = bodyRef.value;
  if (el) el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
}

// #146：加载兜底——此前仅 watch(immediate) 单保险：重启恢复会话时若 immediate 触发时 id 尚空、
// 之后 id 无变化则不触发，轨迹永不加载（重启刷新后轨迹全空，DB 实证 1374 条都在）。
// 双保险：挂载时有值直接加载；之后变化由 watch 触发。
onMounted(() => {
  if (sessionId.value) loadTraceRounds(sessionId.value);
});
watch(
  sessionId,
  (id) => {
    if (id) loadTraceRounds(id);
    for (const k of Object.keys(groupExpanded)) delete groupExpanded[k];
    for (const k of Object.keys(nodeExpanded)) delete nodeExpanded[k];
    for (const k of Object.keys(stepOpen)) delete stepOpen[k];
    nextTick(() => jumpToTop());
  },
  { immediate: true },
);

// 新的一轮出现（倒序下最新轮在顶部）时自动贴顶，便于观察正在进行的 agent 循环
watch(
  () => groups.value.length,
  (n, o) => {
    if (n > o) {
      if (suppressJumpOnLoadMore) return;
      // #232 审核修正：本组件是**倒序**布局（最新在顶部、最旧在底部），
      // 因此 scrollTop==0 表示「正在看最新轮次」，scrollTop 很大才表示「翻到了旧历史」。
      // 阈值从 120 提到 200（与对话区一致）：120px 太小 —— 用户仅下滚 130px 就被保护，
      // 而下滚 100px 仍会被下一次新轮次拽回顶部。
      const el = bodyRef.value;
      const prevHeight = el?.scrollHeight ?? 0;
      const prevTop = el?.scrollTop ?? 0;
      if (el && prevTop > 200) {
        // #232 审核修正：实时新轮次是 **unshift 到数组头部** → 渲染在 DOM **顶部** →
        // 视口被整体下推，用户正在读的那一行会向下漂移。
        // 这里用新增高度补偿 scrollTop，让视口内容保持不动。
        nextTick(() => {
          const node = bodyRef.value;
          if (!node) return;
          const delta = node.scrollHeight - prevHeight;
          if (delta > 0) node.scrollTop = prevTop + delta;
        });
        return;
      }
      nextTick(() => jumpToTop());
    }
  },
);

// #162 C：实时 WS 有新条目到达时，自动展开该条目所属轮次——解决「Agent 在跑但轨迹看不到」。
// 只由实时新增驱动，不影响历史回放「默认全部收起」的既有约定（用户反馈 #4）。
watch(
  () => allTraces.value.length,
  (n, o) => {
    if (o === undefined || n <= o) return;
    const last = allTraces.value[allTraces.value.length - 1];
    if (!last) return;
    const k = headerKey(last);
    if (k && !(k in groupExpanded)) groupExpanded[k] = true;
  },
);

// 让 traceBySession 的响应式在 script 中可见（避免未使用告警）
void traceBySession;
</script>

<style scoped>
.trace-panel {
  display: flex;
  flex-direction: column;
  height: 100%;
  background: var(--bg-secondary);
  color: var(--text-primary);
  min-height: 0;
  /* 面板变窄时允许内部收缩，避免最右文字被父级 overflow:hidden 裁掉 */
  min-width: 0;
  overflow-x: hidden;
}
.tp-header {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  min-height: 34px;
  padding: 5px 10px;
  border-bottom: 1px solid var(--border);
  flex-shrink: 0;
}
.tp-title {
  font-size: 13px;
  font-weight: 600;
}
.tp-count {
  font-size: 11px;
  color: var(--text-muted);
  background: var(--bg-input);
  border-radius: 10px;
  padding: 0 6px;
  line-height: 18px;
}
.tp-toolbar {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
  padding: 5px 10px;
  border-bottom: 1px solid var(--border);
  flex-shrink: 0;
}
.tp-filter {
  width: 90px;
  flex-shrink: 0;
}
.tp-btn {
  font-size: 12px;
  color: var(--text-secondary);
  background: var(--bg-input);
  border: 1px solid var(--border);
  border-radius: 4px;
  padding: 2px 8px;
  cursor: pointer;
  /* 面板较窄时按钮换行而非被压缩截断「展开全部」等文案 */
  flex-shrink: 0;
  white-space: nowrap;
}
.tp-btn:hover {
  color: var(--text-primary);
  border-color: var(--accent);
}
.tp-loadmore {
  text-align: center;
  padding: 10px 0 4px;
}
.tp-legend {
  display: flex;
  gap: 6px;
  padding: 6px 10px;
  border-bottom: 1px solid var(--border);
  flex-shrink: 0;
}
.tp-session-stat {
  padding: 5px 10px;
  font-size: 11px;
  color: var(--text-secondary);
  background: var(--bg-input);
  border-bottom: 1px solid var(--border);
  flex-shrink: 0;
}
.tp-tag {
  font-size: 10px;
  border-radius: 3px;
  padding: 1px 6px;
  line-height: 16px;
}
/* 图例与节点徽标共用同一套配色。用「组合选择器」把特异性提到 2 个类，
   稳定压过 .tp-badge 的基础灰底（历史 bug：.tp-badge 与 .tag-* 同特异性且声明更晚，
   导致节点徽标被灰底覆盖、与图例颜色对不上）。 */
.tp-tag.tag-context, .tp-badge.tag-context { background: #2a4d6e; color: #cfe6ff; }
.tp-tag.tag-llm_request, .tp-badge.tag-llm_request { background: #4a3d6e; color: #e0d4ff; }
.tp-tag.tag-llm_response, .tp-badge.tag-llm_response { background: #2a6e4d; color: #cfffe6; }
.tp-tag.tag-tool, .tp-badge.tag-tool { background: #6e5a2a; color: #ffe9c0; }
.tp-tag.tag-fail, .tp-badge.tag-fail { background: #6e2a2a; color: #ffd0d0; }

.tp-body-wrap {
  position: relative;
  flex: 1;
  min-height: 0;
  display: flex;
}
.tp-body {
  flex: 1;
  overflow-y: auto;
  overflow-x: hidden;
  /* 与对话区一致的内边距，内容不贴边（用户反馈：整个区域应有内边距） */
  padding: 10px 12px;
  font-size: 12px;
}
.tp-empty {
  color: var(--text-muted);
  text-align: center;
  padding: 24px 0;
}

/* 分组（每轮对话） */
.tp-group {
  border: 1px solid var(--border);
  border-radius: 6px;
  margin-bottom: 8px;
  background: var(--bg-primary);
  overflow: hidden;
}
.tp-group-head {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 6px 8px;
  cursor: pointer;
  background: var(--bg-input);
}
.tp-group-head:hover {
  background: rgba(var(--accent-rgb), 0.06);
}
.tp-group-caret {
  font-size: 10px;
  color: var(--text-muted);
  flex-shrink: 0;
}
.tp-group-turn {
  font-size: 11px;
  font-weight: 700;
  color: var(--accent);
  flex-shrink: 0;
}
.tp-group-q {
  flex: 1;
  min-width: 0;
  font-size: 12px;
  color: var(--text-primary);
  font-weight: 500;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.tp-group-count {
  font-size: 10px;
  color: var(--text-muted);
  background: var(--bg-secondary);
  border-radius: 999px;
  padding: 0 6px;
  flex-shrink: 0;
}
.tp-group-body {
  padding: 6px;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

/* 树节点（每条日志记录） */
.tp-node {
  border: 1px solid var(--border);
  border-left: 3px solid var(--border);
  border-radius: 4px;
  background: var(--bg-primary);
}
.tp-node.call { border-left-color: #4a3d6e; }
.tp-node.call.failed { border-left-color: #6e2a2a; }
.tp-node.ctx { border-left-color: #2a4d6e; }
.tp-node.tl { border-left-color: #6e5a2a; }
.tp-node-head {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 4px 8px;
  cursor: pointer;
}
.tp-badge {
  font-size: 10px;
  border-radius: 3px;
  padding: 0 5px;
  line-height: 16px;
  background: var(--bg-input);
  color: var(--text-secondary);
  flex-shrink: 0;
}
:root .tp-meta {
  font-size: 11px;
  color: var(--text-secondary);
  min-width: 0;
  /* 2026-09-16：改「不换行+省略」为「自动换行」，避免「工具 35 个 · stop」被截断成「工具 3…」这类断裂展示 */
  overflow-wrap: anywhere;
  word-break: break-word;
  white-space: normal;
}
.tp-time {
  font-size: 10px;
  color: var(--text-muted);
  margin-left: auto;
  flex-shrink: 0;
}
.tp-chevron {
  font-size: 10px;
  color: var(--text-muted);
  transition: transform 0.15s ease;
  flex-shrink: 0;
}
.tp-chevron.open {
  transform: rotate(90deg);
}
.tp-node-detail {
  border-top: 1px dashed var(--border);
  padding: 4px 8px 6px;
}
/* 调用子树内部的子节点（请求/响应/工具） */
.tp-sub {
  border-left: 2px solid var(--border);
  padding-left: 6px;
  margin: 4px 0;
}
.tp-sub-head {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-bottom: 2px;
}

/* 用户提问节点（Q6）与请求元数据（Q6b）样式 */
.tp-tag.tag-user, .tp-badge.tag-user { background: #2a6e6e; color: #cffaff; }
.tp-node.usr { border-left-color: #2a6e6e; }
.tp-user-q {
  flex: 1;
  min-width: 0;
  font-size: 12px;
  color: var(--text-primary);
  font-weight: 500;
  overflow-wrap: anywhere;
  word-break: break-word;
  white-space: normal;
}
.tp-reqmeta {
  margin: 2px 0 6px;
}
.tp-req-line {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
  margin-bottom: 4px;
}
.tp-req-method {
  font-size: 10px;
  font-weight: 700;
  color: #fff;
  background: #2a6e4d;
  border-radius: 3px;
  padding: 0 6px;
  line-height: 16px;
  flex-shrink: 0;
}
.tp-req-url {
  font-family: var(--font-mono, "Cascadia Code", "Consolas", monospace);
  font-size: 10.5px;
  color: var(--text-secondary);
  word-break: break-all;
  white-space: normal;
}
.tp-req-details {
  margin: 2px 0;
}
.tp-req-details > summary {
  font-size: 11px;
  color: var(--accent);
  cursor: pointer;
  user-select: none;
  list-style: none;
}
.tp-req-details > summary::-webkit-details-marker { display: none; }
.tp-req-details > summary::before {
  content: "▸ ";
}
.tp-req-details[open] > summary::before {
  content: "▾ ";
}

.tp-kv {
  display: flex;
  gap: 6px;
  color: var(--text-secondary);
  margin: 4px 0 2px;
  font-size: 11px;
}
.tp-pre {
  white-space: pre-wrap;
  word-break: break-word;
  font-family: var(--font-mono, "Cascadia Code", "Consolas", monospace);
  font-size: 11px;
  line-height: 1.5;
  background: var(--bg-input);
  border-radius: 4px;
  padding: 6px 8px;
  margin: 2px 0 6px;
  max-height: 240px;
  overflow: auto;
  color: var(--text-primary);
}
.tp-pre.sm {
  max-height: 160px;
  font-size: 10.5px;
  padding: 4px 6px;
}
.tp-pre.tp-err {
  color: #ff9d9d;
  border: 1px solid #6e2a2a;
  background: rgba(110, 42, 42, 0.12);
}
.tp-ok { color: #6fcf97; }
.tp-fail { color: #ff9d9d; }
:root .tp-noresp {
  font-size: 11px;
  color: var(--text-muted);
  padding: 2px 0 6px;
}
.tp-token-line {
  font-size: 11px;
  color: var(--text-secondary);
  margin: 2px 0 6px;
  font-family: var(--font-mono, "Cascadia Code", "Consolas", monospace);
}


/* 步骤视图元数据折叠（其他信息 / 费用信息） */
.tp-meta-fold {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin-top: 4px;
}
.tp-meta-fold details {
  border: 1px solid var(--border);
  border-radius: 6px;
  background: var(--bg-primary);
  overflow: hidden;
}
.tp-meta-fold summary {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 6px 10px;
  font-size: 12px;
  font-weight: 600;
  color: var(--text-secondary);
  cursor: pointer;
  user-select: none;
}
.tp-meta-fold summary:hover { color: var(--accent); }
.tp-meta-body {
  padding: 6px 10px 8px;
  border-top: 1px dashed var(--border);
}
.tp-meta-row {
  display: flex;
  gap: 10px;
  font-size: 11.5px;
  padding: 2px 0;
  color: var(--text-secondary);
}
.tp-meta-row span { flex-shrink: 0; width: 56px; color: var(--text-muted); }
.tp-meta-row b { font-weight: 600; color: var(--text-primary); min-width: 0; overflow-wrap: anywhere; word-break: break-word; }
.tp-meta-url { font-family: var(--font-mono, monospace); font-size: 10.5px; }

/* 详情折叠条内的「弹窗查看」按钮 */
.tp-detail-btn {
  margin-left: auto;
  padding: 1px 8px;
  font-size: 10.5px;
  color: var(--accent);
  background: transparent;
  border: 1px solid rgba(var(--accent-rgb), 0.4);
  border-radius: 4px;
  cursor: pointer;
  flex-shrink: 0;
}
.tp-detail-btn:hover { background: rgba(var(--accent-rgb), 0.12); }
.tp-req-details > summary { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }

/* 弹窗查看：全文 JSON / 文本 */
.tp-dialog-pre {
  margin: 0;
  max-height: 68vh;
  overflow: auto;
  white-space: pre-wrap;
  word-break: break-word;
  font-family: var(--font-mono, "Cascadia Code", Consolas, monospace);
  font-size: 12px;
  line-height: 1.6;
  color: var(--text-primary);
  background: var(--bg-input);
  border-radius: 6px;
  padding: 12px 14px;
}

/* 跳顶/跳底按钮 */
.tp-jump-btn {
  position: absolute;
  right: 12px;
  width: 28px;
  height: 28px;
  border-radius: 50%;
  background: var(--bg-elevated, var(--bg-input));
  border: 1px solid var(--border);
  display: flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  opacity: 0.5;
  transition: opacity 0.2s;
  z-index: 10;
  color: var(--text-secondary);
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.15);
  font-size: 12px;
}
.tp-jump-btn:hover {
  opacity: 1;
  color: var(--accent);
  border-color: var(--accent);
}
.tp-jump-top { top: 12px; }
.tp-jump-bottom { bottom: 12px; }

.tp-fade-enter-active, .tp-fade-leave-active { transition: opacity 0.2s; }
.tp-fade-enter-from, .tp-fade-leave-to { opacity: 0; }

.tp-body::-webkit-scrollbar { width: 8px; }
.tp-body::-webkit-scrollbar-thumb {
  background: var(--border);
  border-radius: 4px;
}
/* #103 工具分类徽标色调 */
.tool-cat { font-weight: 600; border: none; }
/* #110：原为亮色主题硬编码色板（奶油/浅蓝实底），暗色主题下刺眼且「命令」琥珀色极易被误读为失败红。
   改为主题中立的半透明底 + 高亮字，明暗主题都可读。 */
.tone-command { color: #fbbf24; background: rgba(251, 191, 36, 0.14); }
.tone-file { color: #93c5fd; background: rgba(59, 130, 246, 0.16); }
.tone-search { color: #c4b5fd; background: rgba(139, 92, 246, 0.16); }
.tone-network { color: #67e8f9; background: rgba(34, 211, 238, 0.14); }
.tone-code { color: #fda4af; background: rgba(244, 63, 94, 0.15); }
.tone-git { color: #86efac; background: rgba(34, 197, 94, 0.15); }
.tone-task { color: #fde047; background: rgba(250, 204, 21, 0.14); }
.tone-preference { color: #fdba74; background: rgba(249, 115, 22, 0.15); }
.tone-rag { color: #c4b5fd; background: rgba(139, 92, 246, 0.16); }
.tone-browser { color: #7dd3fc; background: rgba(14, 165, 233, 0.15); }
.tone-image { color: #f9a8d4; background: rgba(236, 72, 153, 0.15); }
.tone-process { color: #cbd5e1; background: rgba(148, 163, 184, 0.16); }
.tone-engineering { color: #93c5fd; background: rgba(37, 99, 235, 0.16); }
.tone-system { color: #d4d4d8; background: rgba(161, 161, 170, 0.16); }
.tone-interaction { color: #d8b4fe; background: rgba(168, 85, 247, 0.15); }
.tone-preview { color: #5eead4; background: rgba(20, 184, 166, 0.15); }
.tp-tool-action { color: #6b7280; font-size: 12px; margin-left: 6px; }


/* 视图切换（调试 / 步骤） */
.tp-view-toggle {
  display: flex;
  border: 1px solid var(--border);
  border-radius: 4px;
  overflow: hidden;
  flex-shrink: 0;
}
.tp-view-toggle button {
  font-size: 12px;
  padding: 2px 10px;
  border: none;
  background: var(--bg-input);
  color: var(--text-secondary);
  cursor: pointer;
  white-space: nowrap;
}
.tp-view-toggle button + button {
  border-left: 1px solid var(--border);
}
.tp-view-toggle button.active {
  background: var(--accent);
  color: #fff;
}
.tp-view-toggle button:not(.active):hover {
  color: var(--text-primary);
}

/* 步骤视图（叙事模式）：深度思考 / 操作执行 两级步骤 */
.tp-step {
  border: 1px solid var(--border);
  border-radius: 6px;
  background: var(--bg-primary);
  margin-bottom: 6px;
  overflow: hidden;
}
.tp-step.step-think { border-left: 3px solid #2a6e4d; }
.tp-step.step-action { border-left: 3px solid #6e5a2a; }
.tp-step.step-qa { border-left: 3px solid #2a6e6e; }
.tp-step.step-qa .tp-step-ico { color: #2a6e6e; }
.tp-step-head {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 7px 10px;
  cursor: pointer;
  font-size: 12px;
}
.tp-step-head:hover { background: rgba(var(--accent-rgb), 0.05); }
.tp-step-ico {
  font-size: 11px;
  color: var(--text-muted);
  flex-shrink: 0;
}
.step-think .tp-step-ico { color: #2a6e4d; }
.step-action .tp-step-ico { color: #6e5a2a; }
.tp-step-title {
  font-weight: 600;
  color: var(--text-primary);
  flex-shrink: 0;
}
.tp-step-meta {
  font-size: 11px;
  color: var(--text-secondary);
  overflow-wrap: anywhere;
  word-break: break-word;
  white-space: normal;
  min-width: 0;
}
.tp-step-dots {
  display: inline-flex;
  gap: 3px;
  flex-shrink: 0;
  margin-left: auto;
}
.tp-step-dots i {
  width: 4px;
  height: 4px;
  border-radius: 50%;
  background: var(--accent);
  opacity: 0.35;
  animation: step-dot 1.2s ease-in-out infinite;
}
.tp-step-dots i:nth-child(2) { animation-delay: 0.2s; }
.tp-step-dots i:nth-child(3) { animation-delay: 0.4s; }
@keyframes step-dot {
  0%, 100% { opacity: 0.35; }
  50% { opacity: 1; }
}
.tp-step-body {
  border-top: 1px dashed var(--border);
  padding: 6px 10px 8px;
}
.tp-step-llm .tp-pre { margin-top: 4px; }

/* 交互式问答步骤内容 */
.tp-qa-q, .tp-qa-a {
  font-size: 12px;
  line-height: 1.6;
  color: var(--text-primary);
  white-space: pre-wrap;
  word-break: break-word;
  padding: 2px 0 4px;
}
.tp-qa-label {
  display: inline-block;
  font-size: 10px;
  font-weight: 600;
  color: var(--text-muted);
  border: 1px solid var(--border);
  border-radius: 3px;
  padding: 0 5px;
  margin-right: 8px;
  vertical-align: 1px;
}
.tp-qa-a { color: var(--text-secondary); }

/* #129：调用节点头部的工具 chips 汇总（工具为主角） */
.tp-tools-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  flex: 1 1 auto;
  min-width: 0;
}
.tp-tool-chip {
  font-size: 11px;
  padding: 1px 8px;
  border-radius: 999px;
  background: var(--bg-input);
  border: 1px solid var(--border);
  color: var(--text-secondary);
  white-space: nowrap;
}
.tp-tool-chip i {
  font-style: normal;
  color: var(--text-muted);
}
.tp-meta-sub {
  opacity: 0.7;
  margin-left: auto;
}

/* #130：轮内「执行过程」折叠条 + 过程容器 + 结论段 */
.tp-proc-bar {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 7px 10px;
  background: var(--bg-input);
  border: 1px dashed var(--border);
  border-radius: 8px;
  cursor: pointer;
  font-size: 12px;
  color: var(--text-secondary);
  margin-bottom: 8px;
  transition: border-color 0.15s, color 0.15s;
}
.tp-proc-bar:hover {
  border-color: var(--accent);
  color: var(--accent);
}
.tp-proc-hint {
  margin-left: auto;
  font-size: 11px;
  color: var(--text-muted);
}
.tp-proc-body {
  border-left: 2px solid var(--border);
  padding-left: 8px;
  margin-bottom: 8px;
}
.tp-node.ans {
  border-left: 2px solid var(--accent);
  padding-left: 8px;
}
</style>
