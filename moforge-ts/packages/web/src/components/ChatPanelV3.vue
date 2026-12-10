<template>
  <div class="chat-panel-v3">
    <div class="cp-header">
      <div class="cp-title">
        <el-icon><ChatDotRound /></el-icon>
        <span>{{ sessionStore.activeSessionId ? currentSessionName : "新对话" }}</span>
        <!-- #199 A：标题行红框位置 —— 点击把中栏切换成全宽 Agent 轨迹视图 -->
        <button
          class="cp-trace-btn"
          :class="{ active: traceViewOpen }"
          title="在全宽视图中查看 Agent 内部调用链"
          @click="toggleTraceView()"
        >
          <el-icon><Connection /></el-icon>
          <span>Agent 轨迹</span>
        </button>
        <span class="cp-msg-count" title="本对话区当前显示 / 已加载消息数">对话 {{ visibleMsgCount }} / {{ chatStore.messages.length }} 条</span>
        <!-- #1209-6：会话级累计 token 与时长常驻，省去用户自己跨轮相加 -->
        <span class="cp-session-stat" title="服务端 usage_stats 累计 token；时长按会话创建时间计算">
          会话累计 {{ formatSessionTokens(sessionTokenStats.totalTokens) }} tok · {{ sessionElapsedText }}
        </span>
        <!-- 问题7：状态徽章 — 移除重复的 WorkspaceIndicator（输入卡 toolbar 已显示 workspace 路径） -->
      </div>
      <div class="cp-actions">
        <el-button text size="small" :icon="Clock" :type="historyOpen ? 'primary' : 'default'" @click="historyOpen = !historyOpen">
          聊天记录
        </el-button>
        <el-button text size="small" :icon="Download" @click="exportOpen = true">导出</el-button>
        <!-- #200 B：Token 用量从右侧轨迹页底部移到 header，chip 常驻 + 点击看完整明细 -->
        <el-popover placement="bottom-end" :width="360" trigger="click" popper-class="cp-usage-popper">
          <template #reference>
            <button class="cp-usage-chip" title="Token 用量（点击查看本会话 / 全部会话明细）">
              <i class="cp-usage-dot" />
              <span>用量</span>
            </button>
          </template>
          <UsagePanel />
        </el-popover>
      </div>
    </div>

    <div class="cp-body">
      <!-- #40：非滚动包裹层 —— 跳顶/跳底按钮挂这里（.cp-messages 内部滚动，按钮不随内容滚走） -->
      <div v-if="!traceViewOpen" class="cp-msgs-wrap">
      <div class="cp-messages" ref="scrollRef" @scroll="onScroll" @keydown="onKeydown" tabindex="0">
        <!-- 功能 D：后台子代理任务进度卡片（不阻断主对话流） -->
        <button v-if="visibleMsgCount < chatStore.messages.length" class="cp-loadmore" @click="loadMoreMessages">
          加载更早的对话（已显示 {{ visibleMsgCount }} / {{ chatStore.messages.length }}）
        </button>
        <div v-if="subagentList.length" class="subagent-strip">
          <div
            v-for="t in subagentList"
            :key="t.taskId"
            class="subagent-card"
            :class="'st-' + t.status"
          >
            <span v-if="t.status === 'pending' || t.status === 'running'" class="sa-spinner"></span>
            <el-icon v-else-if="t.status === 'done'"><CircleCheck /></el-icon>
            <el-icon v-else><CircleClose /></el-icon>
            <div class="sa-body">
              <div class="sa-title">{{ t.label }}</div>
              <div class="sa-status">{{ saStatusText(t.status) }}</div>
              <div v-if="t.result" class="sa-result">{{ t.result }}</div>
            </div>
          </div>
        </div>


        <div v-if="!chatStore.messages.length && !agent.isRunning.value" class="cp-empty">
          <div class="cp-empty-logo">
            <!-- 品牌视觉规范 §2：朱砂底 + 宣纸墨滴（方印孔） -->
            <svg width="56" height="56" viewBox="0 0 96 96" role="img" aria-label="墨坊">
              <defs>
                <linearGradient id="emptyBg" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0" stop-color="#AB4A2C" />
                  <stop offset="1" stop-color="#8C3620" />
                </linearGradient>
              </defs>
              <rect width="96" height="96" rx="21.6" fill="url(#emptyBg)" />
              <path fill-rule="evenodd" d="M48 18 C42 32 24 46 24 63 C24 77 34 86 48 86 C62 86 72 77 72 63 C72 46 54 32 48 18 Z M40 57 H56 V72 H40 Z" fill="#F6EFE4" />
            </svg>
          </div>
          <h2 class="cp-empty-title">开始与 {{ BRAND.name }} 对话</h2>
          <p class="cp-empty-sub">描述你的需求，Agent 会自动规划任务、调用工具并完成编码。</p>

          <div class="cp-empty-suggestions">
            <button
              v-for="(s, i) in suggestions"
              :key="i"
              class="cp-suggestion"
              @click="onSend(s)"
            >
              <el-icon><MagicStick /></el-icon>
              <span>{{ s }}</span>
            </button>
          </div>

          <p class="cp-empty-hint">提示：底部输入框按 Enter 发送，Shift + Enter 换行</p>
        </div>

        <!-- 取代任务卡方案：对话区 = 用户提问 + 助手「思考/工具按发生顺序交错」的执行流 + 本轮总结。
             每条 assistant 消息若存在执行流（activity store 按消息 id 归类），就渲染交错执行流，
             否则回退 MessageBubbleV2（历史兼容）；工具调用/文件改动随事件自然内联，不再堆在对话末尾。 -->
        <div
          v-for="m in visibleMessages"
          :key="m.id"
          :data-mid="m.id"
          class="cp-msg"
          :class="m.role"
        >
          <!-- 用户消息：气泡下方常驻显示「复制内容 / 重新生成」操作条（不再藏在 … 里） -->
          <div v-if="m.role === 'user'" class="cp-msg-main">
            <MessageBubbleV2 :msg="m" :active-tool-calls="[]" :collapsed="collapsedQuestions[m.id]" />
            <MessageActionMenu
              class="cp-msg-action-inline"
              :msg="m"
              :show-regenerate="true"
              :show-fold="true"
              :folded="collapsedQuestions[m.id]"
              @regenerate="onRegenerateUser(m)"
              @toggle-fold="toggleFoldQuestion(m.id)"
              @copy="() => {}"
            />
          </div>

          <!-- 助手消息：有执行流则渲染交错执行流，否则回退气泡（历史兼容） -->
          <div v-else-if="m.role === 'assistant'" class="cp-msg-main">
            <template v-if="activity.get(m.id).length">
              <div v-if="hasProcess(m.id)" class="cp-flow-head">
                <button class="cp-flow-toggle" @click="toggleFlow(m.id)" title="展开/收起 Agent 执行过程">
                  <el-icon class="cp-flow-caret" :class="{ open: !collapsedFlows[m.id] }"><ArrowRight /></el-icon>
                  Agent 执行过程
                </button>
                <button class="cp-flow-collapse" @click="toggleFlow(m.id)">{{ collapsedFlows[m.id] ? '展开' : '收起' }}</button>
              </div>
              <!-- #185：收起只作用于「过程区」。此前 v-show 挂在组件外层，收起即把正文一起藏掉，
                   再叠加轮末总结卡 → 屏幕上只剩卡（用户反馈「卡顶替了正文」）。
                   #188：纯正文轮没有过程段，不再显示「Agent 执行过程」头（否则收起一个空区域）。 -->
              <div v-if="hasProcess(m.id) && collapsedFlows[m.id]" class="cp-flow-collapsed">
                {{ flowSummary(m.id) }}
              </div>
              <AgentActivity
                :process-collapsed="hasProcess(m.id) && !!collapsedFlows[m.id]"
                :segments="activity.get(m.id)"
                :streaming="m.streaming"
                :has-round-summary="!!taskStore.roundSummaries.get(m.id)"
              />
            </template>
            <MessageBubbleV2 v-else :msg="cleanMsg(m)" :active-tool-calls="[]" />
            <!-- 助手消息：保留「复制内容」（复制回答），常驻可见、不再用 … 下拉 -->
            <MessageActionMenu
              v-if="activity.get(m.id).length"
              class="cp-msg-action-inline"
              :msg="m"
              :show-regenerate="false"
              :show-flow-toggle="hasProcess(m.id)"
              :flow-collapsed="!!collapsedFlows[m.id]"
              @copy="() => {}"
              @toggle-flow="toggleFlow(m.id)"
            />
            <!-- #1210：本轮「中途补充」汇总（对标 WorkBuddy）——过程中补充内容在执行流对应节点显示，
                 本轮总结出现时执行流自动收起，节点随之隐藏；这里在总结上方汇总列出，保证补充问题不掉队、
                 不固定挂在对话末尾，也不因执行流收起而丢失。 -->
            <div v-if="injectsOf(m.id).length && (collapsedFlows[m.id] || !hasProcess(m.id))" class="cp-inject-summary">
              <div class="cp-inject-sum-title">
                <el-icon><ChatDotRound /></el-icon>
                本轮中途补充 {{ injectsOf(m.id).length }} 条
              </div>
              <div v-for="(inj, ii) in injectsOf(m.id)" :key="inj.id" class="cp-inject-sum-item">
                <span class="cp-inject-sum-idx">{{ ii + 1 }}</span>
                <span class="cp-inject-sum-text">{{ injectText(inj) }}</span>
              </div>
            </div>
            <!-- Issue C：逐轮结果汇总卡，按本回合助手消息 id 从逐轮容器取，渲染在该回合末尾（非全局末张） -->
            <!-- #41-问题1：pending=true 表示服务端总结仍在生成，卡片渲染骨架态，避免「凭空蹦出」 -->
            <TaskSummaryCard
              v-if="taskStore.roundSummaries.get(m.id)"
              :summary="taskStore.roundSummaries.get(m.id)"
              :pending="!!(taskStore.roundSummaries.get(m.id) as any).pending"
              class="cp-msg assistant"
            />
          </div>

          <!-- 工具气泡一律隐藏：工具调用已内联进执行流/右栏轨迹，不再单列 -->
          <div v-else-if="m.role === 'tool'"></div>

          <!-- 系统消息（错误/暂停/确认引导等） -->
          <div v-else class="cp-system-msg">{{ m.content }}</div>
        </div>

        <!-- 问题3/§4.3 + §4.6：HITL 中断卡置于任务流最底部（不再飘在步骤之前），由 tool_start 的 toolCallId 锚定。 -->
        <InterruptCard
          v-if="taskStore.pendingInterrupt"
          :interrupt="taskStore.pendingInterrupt"
          class="cp-interrupt-inline"
        />

      </div>

      <!-- 问题13/§4.13 · #40 修复：跳顶/跳底按钮改挂在「非滚动的」.cp-msgs-wrap 上（而非滚动容器 .cp-messages）。
           挂在滚动容器内且容器设了 position:relative 时，绝对定位会锚定到滚动内容 → 按钮随内容滚出视口，表现为"消失"。 -->
      <transition name="cp-fade">
        <div v-if="showJumpTop" class="cp-jump-btn cp-jump-top" @click="jumpToTop" title="跳到顶部 (Ctrl+Home)">
          <el-icon><Top /></el-icon>
        </div>
      </transition>
      <transition name="cp-fade">
        <div v-if="showJumpBottom" class="cp-jump-btn cp-jump-bottom" @click="jumpToBottom" title="跳到底部 (Ctrl+End)">
          <el-icon><Bottom /></el-icon>
        </div>
      </transition>
      </div>

      <ChatHistoryPanel
        v-if="historyOpen && !traceViewOpen"
        :messages="chatStore.messages"
        :role-filter="['user', 'assistant']"
        @toggle="historyOpen = false"
        @jump="scrollToMessage"
      />
      <!-- #199 A：全宽轨迹视图（与消息流二选一），摆脱右栏 200px 宽度限制 -->
      <div v-if="traceViewOpen" class="cp-trace-view">
        <TracePanel />
      </div>
    </div>

    <!-- #24 待发送消息队列：运行中也可累积/指定发送，当前任务结束自动补发 -->
    <MessageQueuePanel
      v-if="sessionStore.activeSessionId" v-show="!traceViewOpen"
      :session-id="sessionStore.activeSessionId"
      @send-now="(id: string) => agent.sendNow(id)"
      @retry="(id: string) => agent.retryQueueItem(id)"
    />
    <div v-show="!traceViewOpen" class="cp-input" :class="{ 'is-streaming': agent.isRunning.value }">
      <TaskInputCard
        :model-id="settingsStore.activeProvider?.model || ''"
        :models="modelOptions"
        :workspace-path="projectStore.rootPath"
        :workspace-readonly="!!projectStore.rootPath"
        :running="agent.isRunning.value"
        placeholder="描述你的需求，Enter 发送，Shift+Enter 换行"
        @send="(c: string, imgs?: ImgArr, extra?: string) => onSend(c, imgs, extra)"
        @stop="agent.cancelRequest()"
        @send-now="(c: string, imgs?: ImgArr, extra?: string) => onSendNow(c, imgs, extra)"
        @update:model-id="onModelChange"
        @pick-workspace="workspacePickerVisible = true"
      />
    </div>

    <ConfirmDialog @approve="onApprove" @cancel="onCancel" />
    <WorkspacePicker
      :visible="workspacePickerVisible"
      :default-path="projectStore.defaultWorkspace || projectStore.rootPath"
      @close="onWorkspacePickerClose"
      @confirm="(p: string) => onPickWorkspace(p)"
      @use-default="onUseDefaultWorkspace"
    />
    <ExportDialog :visible="exportOpen" :messages="chatStore.messages" @close="exportOpen = false" />
  </div>
</template>

<script setup lang="ts">
import { ref, reactive, computed, watch, nextTick, onMounted, onUnmounted } from "vue";
import { BRAND } from "../config/brand";
// #232 审核修正：#231/P07 移除 onStub 后 ElMessage 在本文件已无任何使用点，
// 删掉这条未使用导入（ESLint 会报 no-unused-vars）。
import { ChatDotRound, Clock, Download, Top, Bottom, MagicStick, ArrowRight, CircleCheck, CircleClose, Connection } from "@element-plus/icons-vue";
import MessageBubbleV2 from "./MessageBubbleV2.vue";
import MessageActionMenu from "./MessageActionMenu.vue";
import ChatHistoryPanel from "./ChatHistoryPanel.vue";
import TaskInputCard from "./TaskInputCard.vue";
import ConfirmDialog from "./ConfirmDialog.vue";
import WorkspacePicker from "./WorkspacePicker.vue";
import ExportDialog from "./ExportDialog.vue";
import InterruptCard from "./InterruptCard.vue";
import AgentActivity from "./AgentActivity.vue";
import TracePanel from "./TracePanel.vue";
import UsagePanel from "./UsagePanel.vue";
import { traceViewOpen, toggleTraceView } from "../composables/traceView";
import MessageQueuePanel from "./MessageQueuePanel.vue";
import { useChatStore } from "../stores/chat";
import { useSettingsStore } from "../stores/settings";
import { useProjectStore } from "../stores/project";
import { useSessionStore } from "../stores/session";
import { useTaskStore } from "../stores/task";
import { useActivityStore } from "../stores/activity";
import { useAgent } from "../composables/useAgent";
import { useMessageQueueStore } from "../stores/messageQueue";
import { getAuthHeaders } from "../api/auth";
import type { ChatMessage } from "../types/chat";

/** #76：模板 v-on 内不能写对象字面量类型（SFC 解析器限制），故用具名别名 */
type ImgArr = { dataUrl: string }[];

/**
 * ChatPanelV3 —— V3 中部对话区（结合 V1 富交互 + V2 输入卡）。
 * 渲染消息流（复用 MessageBubbleV2），助手消息悬停出现操作菜单（重新生成/复制）；
 * 右侧可内嵌聊天记录面板（ChatHistoryPanel，支持跳转定位）；
 * 底部复用 TaskInputCard 输入卡；危险工具确认复用 ConfirmDialog；
 * 工作区选择复用 WorkspacePicker，导出复用 ExportDialog。
 */
const chatStore = useChatStore();
const settingsStore = useSettingsStore();
// #210：对话区只渲染最近 N 条消息，超出由「加载更早」按需取
const historyMessageLimit = computed(() => settingsStore.settings.historyMessageLimit || 30);
const msgLoadMore = ref(1);
const visibleMsgCount = computed(() =>
  Math.min(historyMessageLimit.value * msgLoadMore.value, chatStore.messages.length),
);
const visibleMessages = computed(() => chatStore.messages.slice(-visibleMsgCount.value));
const projectStore = useProjectStore();
const sessionStore = useSessionStore();
const taskStore = useTaskStore();
// #1209-6：会话累计 token（服务端权威 usage_stats）+ 会话时长（会话创建时间起算）。
const sessionTokenStats = ref<{ totalTokens: number; promptTokens: number; completionTokens: number; llmCalls: number; costUsd: number }>({
  totalTokens: 0, promptTokens: 0, completionTokens: 0, llmCalls: 0, costUsd: 0,
});
const sessionElapsedMs = ref(0);
function formatSessionTokens(n: number): string {
  const v = Number(n) || 0;
  return v >= 1000 ? (v / 1000).toFixed(1) + "k" : String(v);
}
const sessionElapsedText = computed(() => {
  const sec = Math.max(0, Math.floor(sessionElapsedMs.value / 1000));
  if (sec < 60) return sec + "s";
  const m = Math.floor(sec / 60);
  if (m < 60) return m + "m" + String(sec % 60).padStart(2, "0") + "s";
  return Math.floor(m / 60) + "h" + String(m % 60).padStart(2, "0") + "m";
});
async function refreshSessionStats() {
  const id = sessionStore.activeSessionId;
  if (!id) { sessionTokenStats.value.totalTokens = 0; return; }
  try {
    const res = await fetch(`/api/stats/token/session?sessionId=${encodeURIComponent(id)}`);
    if (res.ok) sessionTokenStats.value = await res.json();
  } catch { /* 统计失败不阻断主流程 */ }
  const meta = sessionStore.sessions.find((x) => x.id === id);
  if (meta?.createdAt) sessionElapsedMs.value = Math.max(0, Date.now() - new Date(meta.createdAt).getTime());
}
watch(() => sessionStore.activeSessionId, () => { void refreshSessionStats(); }, { immediate: true });
// #1210 审查 P2：会话时长此前只在切会话/消息数变化时算一次，打开后不走动。每秒递增，卸载清理。
const sessionClock = window.setInterval(() => {
  const id = sessionStore.activeSessionId;
  if (!id) return;
  const meta = sessionStore.sessions.find((x) => x.id === id);
  if (meta?.createdAt) sessionElapsedMs.value = Math.max(0, Date.now() - new Date(meta.createdAt).getTime());
}, 1000);
onUnmounted(() => window.clearInterval(sessionClock));
watch(() => chatStore.messages.length, () => { void refreshSessionStats(); });
const queueStore = useMessageQueueStore();
const activity = useActivityStore();
const agent = useAgent();

/** 功能 D：当前进行中/已完成的子代理任务列表（对话区「后台子任务」卡片数据源，不阻断主对话流） */
const subagentList = computed(() => Object.values(agent.subagentTasks.value));
function saStatusText(status: string): string {
  switch (status) {
    case "pending": return "已派发，等待启动…";
    case "running": return "后台执行中…";
    case "done": return "已完成";
    case "failed": return "执行失败";
    default: return status;
  }
}

/** #40：当前运行中轮次的助手消息 id（最后一条 assistant）。
 *  cleanMsg 用它判定「是否该保留 streaming 态」——非当前轮一律视为历史轮次，
 *  强制复位，避免历史消息永远停在「正在生成…」。 */
const lastAssistantId = computed(() => {
  for (let i = chatStore.messages.length - 1; i >= 0; i--) {
    const m = chatStore.messages[i];
    if (m.role === "assistant") return m.id;
  }
  return "";
});

/** 每条助手消息的执行流可单独收起（默认展开），避免过长过程淹没最终结果；收起不影响既有功能 */
const collapsedFlows = ref<Record<string, boolean>>({});
/** 用户手动展开/收起过的消息 id：自动收起时跳过，
 *  避免「下一轮总结到达」把用户刚手动展开的上一轮又收回去（代码审查发现的 UX 缺陷）。 */
const manualFlows = ref<Record<string, boolean>>({});
function toggleFlow(id: string) {
  collapsedFlows.value[id] = !collapsedFlows.value[id];
  manualFlows.value[id] = true;
}
/** 用户提问折叠状态（按消息 id）：点击「折叠问题」把超长提问截断为 3 行，再点展开 */
const collapsedQuestions = reactive<Record<string, boolean>>({});
function toggleFoldQuestion(id: string) {
  collapsedQuestions[id] = !collapsedQuestions[id];
}
/**
 * #201 C：按消息预计算执行流统计。此前 flowSummary() / hasProcess() 在模板里被多次调用，
 * 每次都遍历整条 segments（本轮 57 段），叠加流式事件后展开/收起明显卡顿。
 * 改为依赖 activity.streams 的单个 computed，模板查表 O(1)。
 * #204 F：56 是「过程片段」不是「执行步骤」，文案同步订正。
 */
interface FlowStat { count: number; tools: number; files: number; hasProcess: boolean }
const flowStats = computed<Record<string, FlowStat>>(() => {
  const out: Record<string, FlowStat> = {};
  for (const [id, segs] of Object.entries(activity.streams)) {
    const proc = segs.filter((s) => !(s.kind === "text" && s.channel !== "process"));
    out[id] = {
      count: proc.length,
      tools: proc.filter((s) => s.kind === "tool").length,
      files: proc.filter((s) => s.kind === "file").length,
      hasProcess: proc.length > 0,
    };
  }
  return out;
});
function flowSummary(id: string): string {
  const s = flowStats.value[id];
  if (!s) return "已收起 0 个过程片段 · 0 次工具调用 · 0 个文件改动（点击展开查看）";
  return `已收起 ${s.count} 个过程片段 · ${s.tools} 次工具调用 · ${s.files} 个文件改动（点击展开查看）`;
}

/** #1210：本轮中途补充节点（对标 WorkBuddy——过程中随执行流滚动，总结时在总结上方汇总） */
function injectsOf(id: string): Array<{ id: string; target?: string; detail?: string }> {
  return (activity.get(id) || []).filter((s: any) => s.kind === "meta" && s.tag === "inject") as any[];
}
/** 优先取 detail 里「补充内容：」后的完整文本，回退 target */
function injectText(inj: { target?: string; detail?: string }): string {
  const detail = String(inj.detail || "");
  const m = detail.match(/补充内容：([^\n]*)/);
  return (m ? m[1] : detail) || String(inj.target || "");
}

/** #188：是否存在「过程段」。纯问答轮（只有正文）不显示「Agent 执行过程」折叠头 */
function hasProcess(id: string): boolean {
  return !!flowStats.value[id]?.hasProcess;
}

/** 本轮执行流是否含「实质执行细节」：工具调用 / 文件改动 / 深度思考。
 *  曾用于「有细节的轮次保持展开」（问题1 修复）；现按用户要求改为全默认折叠「Agent 执行过程」，
 *  仅在用户手动展开时展示，故本函数目前仅作语义判断保留。 */
function hasExecutionDetail(id: string): boolean {
  return activity.get(id).some(
    (s) => s.kind === "tool" || s.kind === "file" || s.kind === "thinking",
  );
}

// 用户反馈：本轮对话总结输出时，自动收起上方「Agent 执行过程」，让最终结果（总结卡）更突出
// 注意：Pinia setup store 会自动解包 ref —— taskStore.roundSummaries 直接就是 Map（不是 ref），
// 之前写成 roundSummaries.value 恒为 undefined，watch 永不触发（本轮总结出现时不收起）。
// 修正：watch Map 本身；setRoundSummary 每次替换为新 Map → 引用变化触发本 watch。
watch(
  () => taskStore.roundSummaries,
  (next) => {
    if (!next) return;
    for (const id of next.keys()) {
      // 用户已手动展开/收起过的轮次不再自动收起，尊重用户操作
      if (manualFlows.value[id]) continue;
      // 用户要求（2026-09-28）：本轮总结出现时直接收起上方「Agent 执行过程」，让总结报告成为对话区主角；
      // 含工具/文件/思考的轮次同样默认折叠（不再保持展开），用户可手动展开查看。
      // #102：仅当该轮**确实有总结卡**时才收起——纯问答轮（0 工具）按 #70/#75 不产卡，
      // 其答案正文就在执行流的 text 段里，若也收起则「无卡可看 + 答案被藏」→ 屏幕全空
      // （用户反馈「对话被收起来了、也没有总结」）。无卡则不收起，让答案常驻可见。
      if (hasProcess(id) && taskStore.roundSummaries.get(id)) collapsedFlows.value[id] = true;
    }
  }
);

// #226：实时终态收起。finalizeStream（done/error/cancel/pause/断连收敛统一入口）整体替换 terminalOutcome 引用，
// 本 watch 必触发——错误终态无总结卡，上面的 roundSummaries watch 不触发；messages/streams 原地 mutation
// 不换引用、非 deep watch 捕捉不到（已实测）。本轮结束且有过程段即收起，正文/总结卡/错误消息恒显不受影响。
watch(
  () => activity.terminalOutcome,
  (next) => {
    if (!next) return;
    for (const id of Object.keys(next)) {
      if (manualFlows.value[id]) continue;
      if (hasProcess(id)) collapsedFlows.value[id] = true;
    }
  },
);

// 刷新 / 切会话后：历史「Agent 执行过程」默认折叠（用户要求）。
// 同时依赖 messages 与 activity.streams：两者由 session.ts:118 与 activity.load 各自异步加载、顺序不保，
// 单一依赖会出现竞态导致刷新后仍不折叠；用 m.streaming 跳过实时流式轮次，避免输出中被误折叠。
// 用户手动展开/收起过（manualFlows）的轮次尊重其操作；已折叠过的（collapsedFlows 非 undefined）不再重复处理。
watch(
  () => [chatStore.messages, activity.streams],
  () => {
    for (const m of chatStore.messages) {
      if (m.role !== "assistant") continue;
      if (m.streaming) continue;
      if (manualFlows.value[m.id]) continue;
      // 用户要求（2026-09-28）：刷新 / 切会话后，历史轮次默认折叠「Agent 执行过程」（含工具/文件/思考）
      // #226：不再要求「有总结卡」——错误终态/简单无卡轮同样要收起。#185 已把正文拆到过程区之外恒显，
      //       收起过程区不会藏掉正文/总结卡/错误消息；纯问答轮 hasProcess=false 本就不显示收起头（#188）。
      if (hasProcess(m.id) && collapsedFlows.value[m.id] === undefined) {
        collapsedFlows.value[m.id] = true;
      }
    }
  },
  // #201 C：去掉 deep:true。历史执行流 load() 是整体替换 streams 引用，仍会触发；
  // 实时流式轮本就被 m.streaming 跳过，深度遍历只会让每次事件都全量重算。
);

// 能力 B-2：切会话 / 首屏时从服务端回放历史执行流（刷新不丢「Agent 执行过程」，替代原 localStorage 方案）。
// 整体替换内存缓冲（切会话时无在途轮次，安全）；实时 WS 事件仍会向 activity.streams 追加新轮次。
watch(
  () => sessionStore.activeSessionId,
  (id) => {
    if (id) void activity.load(id);
    else activity.reset();
  },
  { immediate: true },
);

// #24 切会话时从 localStorage 加载该会话的待发送队列
watch(
  () => sessionStore.activeSessionId,
  (id) => { if (id) queueStore.load(id); },
  { immediate: true },
);

/** 首屏欢迎页的示例提示，点击直接发送 */
const suggestions = [
  "帮我在当前项目里新建一个用户登录模块",
  "审查这段代码并给出优化建议",
  "解释一下 Vue 3 的响应式原理",
  "把这个 Python 脚本改成 TypeScript",
];

const scrollRef = ref<HTMLElement>();
const historyOpen = ref(false);
const workspacePickerVisible = ref(false);
const exportOpen = ref(false);

// 用户未选择工作目录就发送消息时，先把内容挂起，等 WorkspacePicker 确认后再发
const pendingSend = ref<{ content: string; images?: { dataUrl: string }[]; extra?: string } | null>(null);

// 问题13/§4.13：智能贴底 — 用户在底部时新消息自动滚底，翻看历史时不打断
const isPinnedToBottom = ref(true);
// #223：强制贴底时间窗。切会话 / 主动发消息 / 首屏 / 回到应用时开启，
// 覆盖「历史消息异步分批落地」的窗口；用户一旦主动上翻立即失效。
let forceBottomUntil = 0;
const FORCE_BOTTOM_LEAVE_PX = 80;
// 问题13/§4.13：跳顶/跳底按钮显隐（仅需要时出现）
const showJumpTop = ref(false);
const showJumpBottom = ref(false);

// 问题8/§4.8：组件挂载时拉取当前 Provider 的模型列表
onMounted(() => {
  settingsStore.fetchModels();
  // 问题（用户反馈 #2）：流式回答文本写进消息内部的 activity 段，chatStore.messages.length 不变，
  // 原仅监听 length 的 watcher 不触发滚动。用 MutationObserver 监听 .cp-messages 内容增长，
  // 用户贴底时自动滚到底（翻看历史时 isPinnedToBottom=false 不打断）。
  const el = scrollRef.value;
  if (el && "MutationObserver" in window) {
    const mo = new MutationObserver(() => {
      const box = scrollRef.value;
      // #223：切会话 / 主动发消息后的强制窗口内无视「翻历史」态，
      // 保证异步分批落地的历史消息每一批都停在最新一条。
      if (box && (shouldForceBottom() || isPinnedToBottom.value)) {
        box.scrollTop = box.scrollHeight;
        isPinnedToBottom.value = true;
      }
      // #40：内容变化后立即重算跳转按钮显隐（不能只依赖用户手动滚动）
      updateJumpButtons();
    });
    mo.observe(el, { childList: true, subtree: true, characterData: true });
    onUnmounted(() => mo.disconnect());
  }
  // #40：首屏 + 容器尺寸变化时重算（历史会话加载后按钮也应出现）
  nextTick(updateJumpButtons);
  if (el && "ResizeObserver" in window) {
    const ro = new ResizeObserver(() => updateJumpButtons());
    ro.observe(el);
    onUnmounted(() => ro.disconnect());
  }
  // #223：首屏滚到最新一条（历史消息异步加载由强制窗口覆盖）
  requestForceBottom(1200);
});
// #223：从其它软件切回时，若用户本就贴底则确保停在最底部；正在翻历史则不打断。
document.addEventListener("visibilitychange", onVisibilityChange);
onUnmounted(() => document.removeEventListener("visibilitychange", onVisibilityChange));
// 问题8/§4.8：切换 Provider 时重新拉取模型列表
watch(() => settingsStore.settings.activeProvider, (pid) => {
  if (pid) settingsStore.fetchModels(pid);
});

/**
 * #231/P03：一次点击即可跨厂商切模型。
 * ModelSelector 上抛 `厂商ID::模型ID`；旧实现只调 setActiveModel，
 * 导致想换厂商必须先去设置页改 activeProvider（用户反馈的主要摩擦点）。
 */
function onModelChange(v: string) {
  const sep = v.indexOf("::");
  if (sep > 0) {
    const providerId = v.slice(0, sep);
    const modelId = v.slice(sep + 2);
    settingsStore.setActiveProvider(providerId);
    settingsStore.setActiveModel(modelId);
    // 切到新厂商后拉一次该厂商的模型列表，后续下拉才有完整候选
    settingsStore.fetchModels(providerId);
  } else {
    settingsStore.setActiveModel(v);
  }
}

const modelOptions = computed(() => {
  // 二级结构：模型列表来自「当前厂商」自身缓存的 models 字段（fetchModels 实时拉取后写入）
  const provider = settingsStore.activeProvider;
  if (provider?.models && provider.models.length > 0) {
    return provider.models.map((m) => ({ id: m.id, name: m.name }));
  }
  // 回退：厂商默认单模型（避免下拉空白）
  if (provider) {
    return [{ id: provider.model, name: provider.model }];
  }
  return [];
});

const currentSessionName = computed(() => {
  const s = sessionStore.sessions.find((x) => x.id === sessionStore.activeSessionId);
  return s?.name || "新对话";
});

// §4.1 重构 + 多任务修复：逐轮结果汇总由各回合助手消息 id 归档到 taskStore.roundSummaries，
// 由对话区该回合末尾的 TaskSummaryCard 渲染（见上方 assistant 分支），不再依赖全局单值 summary / SUMMARY 文本回退。

/** 问题13/§4.13：记录贴底状态 + 控制跳顶/跳底按钮显隐。
 *  #40：抽成独立函数 —— 除滚动外，还需在挂载 / 内容变化 / 尺寸变化时重算，
 *  否则首屏或历史会话加载后按钮一直不出现（旧实现只在 @scroll 里赋值）。 */
function updateJumpButtons() {
  const el = scrollRef.value;
  if (!el) return;
  const distFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
  isPinnedToBottom.value = distFromBottom < 50;
  showJumpTop.value = el.scrollTop > 200;
  showJumpBottom.value = distFromBottom > 200;
}

/** #223：强制贴底窗口是否仍有效（覆盖历史消息异步分批落地）。 */
function shouldForceBottom(): boolean {
  return Date.now() < forceBottomUntil;
}
/** #223：立即滚到当前最底部，并在下一帧补一次（DOM 高度常在本帧之后才稳定）。 */
function scrollBottomNow(): void {
  const el = scrollRef.value;
  if (!el) return;
  el.scrollTop = el.scrollHeight;
  nextTick(() => {
    const box = scrollRef.value;
    if (box) box.scrollTop = box.scrollHeight;
    updateJumpButtons();
  });
}
/** #223：开启强制贴底窗口（切会话 / 主动发消息 / 首屏）。用户主动上翻会由 onScroll 终止。 */
function requestForceBottom(windowMs = 900): void {
  isPinnedToBottom.value = true;
  forceBottomUntil = Date.now() + windowMs;
  scrollBottomNow();
}
/** #223：切回本应用时仅在贴底（未在翻历史）时归位，尊重用户的历史查看位置。 */
function onVisibilityChange(): void {
  if (document.visibilityState !== "visible") return;
  if (isPinnedToBottom.value || shouldForceBottom()) scrollBottomNow();
  else updateJumpButtons();
}
function onScroll() {
  const el = scrollRef.value;
  // #223：用户主动离开底部 → 立即作废强制窗口，翻看历史不被自动滚底打断。
  if (el && shouldForceBottom()) {
    const dist = el.scrollHeight - el.scrollTop - el.clientHeight;
    if (dist > FORCE_BOTTOM_LEAVE_PX) forceBottomUntil = 0;
  }
  updateJumpButtons();
}

/** 问题13/§4.13：smooth 跳顶/跳底 */
function loadMoreMessages() {
  // #223：主动翻历史 → 同时解除强制窗口与智能贴底，否则 msgLoadMore 引起的
  // DOM 变化会被 MutationObserver 误判为「仍在底部」，把用户拉回最新一条。
  forceBottomUntil = 0;
  isPinnedToBottom.value = false;
  msgLoadMore.value += 1;
  nextTick(() => jumpToTop());
}

function jumpToTop() {
  // #223：用户主动跳顶 = 明确要看历史，终止强制贴底与智能贴底
  forceBottomUntil = 0;
  isPinnedToBottom.value = false;
  scrollRef.value?.scrollTo({ top: 0, behavior: "smooth" });
}
function jumpToBottom() {
  const el = scrollRef.value;
  if (el) el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
}

/** 问题13/§4.13：键盘快捷键 Cmd/Ctrl+Home/End */
function onKeydown(e: KeyboardEvent) {
  if (!(e.ctrlKey || e.metaKey)) return;
  if (e.key === "Home") { e.preventDefault(); jumpToTop(); }
  else if (e.key === "End") { e.preventDefault(); jumpToBottom(); }
}

/** 新消息到达自动滚动到底部 — 仅当用户在底部时（智能贴底，不打断翻看历史） */
watch(
  () => chatStore.messages.length,
  () => {
    nextTick(() => {
      const el = scrollRef.value;
      if (el && (shouldForceBottom() || isPinnedToBottom.value)) {
        el.scrollTop = el.scrollHeight;
        isPinnedToBottom.value = true;
      }
      // #40：消息增删后重算按钮显隐
      updateJumpButtons();
    });
  }
);

/** #223：切换会话 → 重置历史加载页数并强制滚到该会话最新一条。
 *  旧会话遗留的「翻历史」状态（isPinnedToBottom=false）在这里复位；
 *  历史消息由 session.ts 异步分批加载，用较长的强制窗口覆盖，避免 nextTick 抢跑。 */
watch(
  () => sessionStore.activeSessionId,
  () => {
    msgLoadMore.value = 1;
    requestForceBottom(1500);
  },
);

/**
 * 无显式工作目录时，自动在默认根下建 `task-YYYYMMDD-HHMMSS` 子目录并作为本轮工作空间。
 * 对应「首页直接发问 / 使用默认目录」场景：不再阻塞弹选择器，也不写入不存在的 /workspace。
 * 失败（后端异常/无默认根）返回 null，调用方退化为弹出选择器。
 */
async function ensureAutoWorkspace(): Promise<string | null> {
  try {
    const res = await fetch("/api/project/auto-workspace", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...getAuthHeaders() },
      body: JSON.stringify({}),
    });
    if (res.ok) {
      const data = await res.json();
      return data.path || null;
    }
  } catch {
    // 网络异常静默降级
  }
  return null;
}

/** 是否还没有可用的真实工作目录：无会话 / 无 rootPath / 仅旧的 /workspace 占位都算未就绪，需自动建 dated 工作空间。 */
function needsWorkspace(): boolean {
  const rp = projectStore.rootPath;
  return !sessionStore.activeSessionId || !rp || rp === "/workspace";
}

/** 发送用户消息（V3 复用 useAgent.sendMessage，问题10/§4.10 支持图片） */
async function onSend(content: string, images?: { dataUrl: string }[], extra?: string) {
  // #223：用户主动发起新一轮 → 回到最新对话（即使此前正在翻历史）
  requestForceBottom(1500);
  // 【时序修复】Agent 运行中（含轮末总结生成窗口）直接交由 sendMessage 入队，
  // 不先 await 工作空间——否则 await 期间回合可能恰好结束（isRunning 翻 false），
  // 消息会绕过入队守卫另起一轮，出现「总结阶段发的消息没进队列」。
  if (agent.isRunning.value) {
    await agent.sendMessage(content, images, extra);
    return;
  }
  // 无会话/工作目录：自动建 dated 工作空间并绑定，再发送（不再阻塞弹选择器）
  if (needsWorkspace()) {
    const dir = await ensureAutoWorkspace();
    if (!dir) {
      pendingSend.value = { content, images, extra };
      workspacePickerVisible.value = true;
      return;
    }
    await projectStore.setWorkspace(dir);
  }
  await agent.sendMessage(content, images, extra);
}

/** #24 指定发送（来自输入卡闪电键）：空闲直接发；运行中插队队首（当前轮结束后优先发） */
async function onSendNow(content: string, images?: { dataUrl: string }[], extra?: string) {
  // #223：指定发送同样是主动发起交互，回到最新对话
  requestForceBottom(1500);
  if (needsWorkspace()) {
    const dir = await ensureAutoWorkspace();
    if (!dir) {
      pendingSend.value = { content, images };
      workspacePickerVisible.value = true;
      return;
    }
    await projectStore.setWorkspace(dir);
  }
  await agent.sendNowContent(content, images, extra);
}

/** 重新生成：针对被点击的那条用户提问重发，触发 Agent 重新回答 */
async function onRegenerateUser(m: ChatMessage) {
  await agent.regenerate(m.content);
}

/** 危险工具确认：同意 */
function onApprove() {
  const c = chatStore.pendingConfirmation;
  if (c) agent.confirmResponse(c.confirmId, true);
}

/** 危险工具确认：拒绝 */
function onCancel() {
  const c = chatStore.pendingConfirmation;
  if (c) agent.confirmResponse(c.confirmId, false);
}

/** 选择工作目录并切换/新建会话 */
async function onPickWorkspace(path: string) {
  workspacePickerVisible.value = false;
  await projectStore.setWorkspace(path);
  // 若本次弹窗是由发送消息触发，目录选定后自动把挂起的消息发出去
  if (pendingSend.value) {
    const { content, images, extra } = pendingSend.value;
    pendingSend.value = null;
    await agent.sendMessage(content, images, extra);
  }
}

/** 使用默认工作目录：自动在默认根下建 dated 子目录作为工作空间（与首页直接发问同逻辑） */
async function onUseDefaultWorkspace() {
  workspacePickerVisible.value = false;
  const dir = await ensureAutoWorkspace();
  if (!dir) return;
  await projectStore.setWorkspace(dir);
  // 若本次弹窗是由发送消息触发，目录选定后自动把挂起的消息发出去
  if (pendingSend.value) {
    const { content, images, extra } = pendingSend.value;
    pendingSend.value = null;
    await agent.sendMessage(content, images, extra);
  }
}

/** 选择器关闭时清理挂起状态，避免用户取消后残留 */
function onWorkspacePickerClose() {
  workspacePickerVisible.value = false;
  pendingSend.value = null;
}

/** 点击聊天记录条目，定位到对应消息 */
function scrollToMessage(messageId: string) {
  // #223：用户主动定位历史消息 → 终止强制贴底与智能贴底，
  // 否则 msgLoadMore 扩容触发的 MutationObserver 会把目标消息拉回底部。
  forceBottomUntil = 0;
  isPinnedToBottom.value = false;
  // #217：聊天记录面板按「最近 N 个 user/assistant」取，对话区按「最近 N 条全部角色」取，
  // 两者集合并不重合（中间夹着 system 消息）。若目标未渲染，先扩大可见范围再滚动，避免静默失败。
  const idx = chatStore.messages.findIndex((m) => m.id === messageId);
  if (idx >= 0) {
    const need = chatStore.messages.length - idx;
    const per = Math.max(1, historyMessageLimit.value);
    const pages = Math.ceil(need / per);
    if (pages > msgLoadMore.value) msgLoadMore.value = pages;
  }
  nextTick(() => {
    const el = scrollRef.value?.querySelector(`[data-mid="${messageId}"]`);
    if (el) el.scrollIntoView({ behavior: "smooth", block: "center" });
  });
}

/** 历史兼容：执行流缺失（如会话切换后 activity 被 reset）的助手消息回退气泡时，
 *  剥掉 STEP/SUMMARY 结构化标记，避免把控制字符拍平到对话区。
 *
 *  #40 修复「历史轮次永远停在『正在生成…』」：
 *  本函数服务于「无执行流的助手消息」这条回退路径（纯文本问答轮不产生工具段/思考段，
 *  执行流可能为空）。此时若消息仍带 streaming=true（WS 在 done 到达前断开、或刷新后
 *  该轮未收到终态），气泡会永远显示占位、正文永不渲染。判定：只要该消息不是
 *  「当前正在运行的最后一条助手消息」，就一律视为历史轮次 → 强制复位 streaming。 */
function cleanMsg(m: ChatMessage): ChatMessage {
  if (m.role !== "assistant") return m;
  const content = m.content
    .replace(/\u2063STEP\u2063[\s\S]*?\u2063/g, "")
    .replace(/\u2063SUMMARY\u2063/g, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  // 非「当前运行中的最后一条助手消息」→ 历史轮次，强制非流式（#40）
  const isLive = agent.isRunning.value && m.id === lastAssistantId.value;
  const streaming = isLive ? m.streaming : false;
  return { ...m, content, streaming };
}
</script>

<style scoped>
/* 功能 D：后台子代理任务进度卡片 */
.subagent-strip {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin: 8px 0 4px;
}
.subagent-card {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  padding: 10px 12px;
  border: 1px solid var(--border);
  border-left: 3px solid var(--accent);
  border-radius: 8px;
  background: var(--bg-input);
  font-size: 13px;
}
.subagent-card.st-done { border-left-color: #2ecc71; }
.subagent-card.st-failed { border-left-color: #e74c3c; }
.subagent-card .sa-body { min-width: 0; flex: 1; }
.subagent-card .sa-title { font-weight: 600; color: var(--text-primary); }
.subagent-card .sa-status { color: var(--text-secondary); margin-top: 2px; }
.subagent-card .sa-result {
  margin-top: 4px;
  color: var(--text-secondary);
  font-size: 12px;
  white-space: pre-wrap;
  max-height: 120px;
  overflow: auto;
}
.subagent-card .el-icon { margin-top: 2px; color: var(--accent); }
.subagent-card.st-done .el-icon { color: #2ecc71; }
.subagent-card.st-failed .el-icon { color: #e74c3c; }
.sa-spinner {
  width: 14px;
  height: 14px;
  margin-top: 2px;
  border: 2px solid var(--border);
  border-top-color: var(--accent);
  border-radius: 50%;
  animation: sa-spin 0.8s linear infinite;
  flex-shrink: 0;
}
@keyframes sa-spin { to { transform: rotate(360deg); } }

.chat-panel-v3 {
  flex: 1;
  display: flex;
  flex-direction: column;
  height: 100%;
  overflow: hidden;
  background: var(--bg-primary);
  min-width: 0;
}
.cp-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 10px 16px;
  border-bottom: 1px solid var(--border);
  flex-shrink: 0;
}
.cp-title {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 14px;
  font-weight: 600;
  color: var(--text-primary);
}
.cp-actions {
  display: flex;
  align-items: center;
  gap: 4px;
}
/* #199 A：标题行轨迹切换按钮（红框位置） */
.cp-trace-btn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  margin-left: 12px;
  padding: 3px 10px;
  font-size: 12px;
  color: var(--text-secondary);
  background: var(--bg-input);
  border: 1px solid var(--border);
  border-radius: 999px;
  cursor: pointer;
  white-space: nowrap;
}
.cp-trace-btn:hover { color: var(--text-primary); border-color: var(--accent); }
.cp-trace-btn.active {
  color: var(--accent);
  border-color: var(--accent);
  background: var(--bg-tertiary);
  font-weight: 600;
}
/* #200 B：用量 chip */
.cp-usage-chip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 3px 9px;
  font-size: 12px;
  color: var(--text-secondary);
  background: var(--bg-input);
  border: 1px solid var(--border);
  border-radius: 999px;
  cursor: pointer;
  white-space: nowrap;
}
.cp-usage-chip:hover { color: var(--text-primary); border-color: var(--accent); }
.cp-usage-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--accent);
  opacity: 0.75;
}
/* #199 A：全宽轨迹视图 */
.cp-trace-view {
  flex: 1;
  min-width: 0;
  min-height: 0;
  display: flex;
  overflow: hidden;
  border-top: 1px solid var(--border);
}
.cp-trace-view > * { flex: 1; min-width: 0; }
.cp-body {
  flex: 1;
  display: flex;
  overflow: hidden;
  min-height: 0;
}
/* #40：非滚动的定位包裹层。跳顶/跳底按钮的定位祖先必须是「不滚动」的容器，
   否则（祖先为滚动容器时）绝对定位会锚定到滚动内容、按钮随内容滚出视口 → 看似消失。 */
.cp-msgs-wrap {
  position: relative;
  flex: 1;
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
}
.cp-messages {
  flex: 1;
  overflow-y: auto;
  padding: 20px 20px 16px;
  min-width: 0;
  /* 问题3：让消息流贴底 — 旧实现用 justify-content: flex-end，但 flex 滚动容器
     在内容超高时会把顶部溢出挤到容器之上、滚动条无法上滚（经典 flex overflow 坑）。
     改用「首个子元素 margin-top:auto」等价技巧：内容少时把首元素推到底部（同样贴底），
     内容多时 auto 边距归零、从顶部正常滚动，彻底规避该 bug。 */
  display: flex;
  flex-direction: column;
}
/* 贴底技巧：首个在流子元素吃掉顶部剩余空间；溢出时归零 → 可正常上滚 */
.cp-messages > :first-child {
  margin-top: auto;
}
.cp-empty {
  /* 问题2：撑满剩余 msgs 高度并居中内容 — 让输入框贴底的同时，引导文案视觉上居中而非贴顶。
     flex:1 把 empty 撑满 cp-messages 的剩余高度，justify-content:center 让内容垂直居中。 */
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 10px;
  color: var(--text-muted);
  text-align: center;
  max-width: 560px;
  margin: 0 auto;
  padding: 24px 16px;
}
.cp-empty-logo {
  margin-bottom: 4px;
  filter: drop-shadow(0 4px 12px rgba(var(--accent-rgb), 0.25));
}
.cp-empty-title {
  font-size: 22px;
  font-weight: 700;
  color: var(--text-primary);
  margin: 0;
  letter-spacing: -0.5px;
}
.cp-empty-sub {
  font-size: 14px;
  color: var(--text-secondary);
  margin: 0;
  line-height: 1.6;
  max-width: 420px;
}
.cp-empty-suggestions {
  display: grid;
  grid-template-columns: repeat(2, 1fr);
  gap: 10px;
  margin: 16px 0 4px;
  width: 100%;
  max-width: 520px;
}
.cp-suggestion {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 11px 14px;
  background: var(--bg-card, var(--bg-secondary));
  border: 1px solid var(--border);
  border-radius: 10px;
  color: var(--text-secondary);
  font-size: 13px;
  cursor: pointer;
  text-align: left;
  transition: all 0.18s ease;
}
.cp-suggestion:hover {
  border-color: var(--accent);
  color: var(--text-primary);
  background: rgba(var(--accent-rgb), 0.06);
  transform: translateY(-1px);
}
.cp-suggestion .el-icon {
  color: var(--accent);
  flex-shrink: 0;
}
.cp-empty-hint {
  font-size: 12px;
  color: var(--text-muted);
  margin: 8px 0 0;
}
.cp-msg {
  margin-bottom: 18px;
}
.cp-msg-main {
  position: relative;
}
/* 用户/助手消息下方的常驻操作条：正常流、始终可见（不再 hover 才出现、不再用 … 下拉） */
:root .cp-msg-action-inline {
  margin-top: 6px;
}
/* #1210：本轮中途补充汇总（总结上方，对标 WorkBuddy） */
.cp-inject-summary {
  margin: 8px 0 2px;
  padding: 6px 10px;
  border-left: 2px solid var(--accent, #409eff);
  background: rgba(var(--accent-rgb), 0.06);
  border-radius: 0 6px 6px 0;
}
.cp-inject-sum-title {
  display: flex; align-items: center; gap: 5px;
  font-size: 11px; color: var(--accent, #409eff); font-weight: 600;
  margin-bottom: 4px;
}
.cp-inject-sum-item {
  display: flex; align-items: flex-start; gap: 6px;
  font-size: 12px; color: var(--text-secondary); line-height: 1.5;
  padding: 2px 0;
}
.cp-inject-sum-idx {
  flex-shrink: 0; font-size: 10px; color: var(--text-muted);
  background: var(--bg-secondary, #f5f7fa); border-radius: 999px;
  min-width: 16px; text-align: center; padding: 0 4px;
}
.cp-inject-sum-text { white-space: pre-wrap; word-break: break-word; }
.cp-flow-head {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 2px 0 4px;
}
.cp-flow-toggle {
  display: flex;
  align-items: center;
  gap: 4px;
  background: none;
  border: none;
  padding: 2px 0;
  cursor: pointer;
  color: var(--text-muted);
  font-size: 12px;
  font-weight: 600;
}
.cp-flow-caret {
  color: var(--text-muted);
  transition: transform 0.15s;
}
.cp-flow-caret.open { transform: rotate(90deg); }
.cp-flow-collapse {
  margin-left: auto;
  background: none;
  border: 1px solid var(--border);
  border-radius: 4px;
  color: var(--text-secondary);
  font-size: 11px;
  padding: 1px 8px;
  cursor: pointer;
}
.cp-flow-collapse:hover { border-color: var(--accent); color: var(--text-primary); }
.cp-flow-collapsed {
  font-size: 12px;
  color: var(--text-muted);
  background: var(--bg-input);
  border: 1px dashed var(--border);
  border-radius: 6px;
  padding: 6px 10px;
  margin-bottom: 6px;
}
.cp-tool-msg {
  display: flex;
  gap: 8px;
  font-size: 12px;
  color: var(--text-muted);
  background: var(--bg-input);
  border: 1px solid var(--border);
  border-radius: 6px;
  padding: 6px 10px;
}
.cp-tool-label {
  flex-shrink: 0;
  font-weight: 600;
}
.cp-tool-msg pre {
  margin: 0;
  overflow-x: auto;
  max-width: 100%;
}
.cp-system-msg {
  font-size: 12px;
  color: var(--text-muted);
  background: var(--bg-secondary);
  border-left: 2px solid var(--border);
  padding: 6px 10px;
  border-radius: 4px;
}
.cp-input {
  flex-shrink: 0;
  padding: 12px 20px 16px;
  display: flex;
  justify-content: center;
}

/* 问题13/§4.13：浮动跳顶/跳底按钮 */
.cp-jump-btn {
  position: absolute;
  right: 16px;
  width: 32px;
  height: 32px;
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
}
.cp-jump-btn:hover {
  opacity: 1;
  color: var(--accent);
  border-color: var(--accent);
}
.cp-jump-top {
  top: 12px;
}
.cp-jump-bottom {
  bottom: 12px;
}
/* 问题3/§4.3：对话区内联 InterruptCard 样式。
   2026-09-13 用户反馈：授权卡此前 `align-self:flex-start` + `max-width:85%`，
   会使 flex 子项收缩到「内容宽度」，实测仅占对话区约六成、命令/影响说明横向空间不足。
   改为撑满对话区（与消息行同宽），让命令片段与授权操作有足够宽度。 */
.cp-interrupt-inline {
  margin: 8px 0;
  align-self: stretch;
  max-width: none;
  width: 100%;
}

.cp-fade-enter-active, .cp-fade-leave-active {
  transition: opacity 0.2s;
}
.cp-fade-enter-from, .cp-fade-leave-to {
  opacity: 0;
}

/* 执行中扫光（对标 V2 输入区）：顶部扫光条 + 柔和光晕，agent 处理过程中始终可见 */
.cp-input.is-streaming {
  position: relative;
  box-shadow: 0 -2px 20px -6px var(--accent);
}
.cp-input.is-streaming::before {
  content: "";
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  height: 2px;
  background: linear-gradient(90deg, transparent, var(--accent), transparent);
  background-size: 50% 100%;
  animation: cp-scan 1.5s linear infinite;
  z-index: 5;
}
@keyframes cp-scan {
  0% { background-position: -100% 0; }
  100% { background-position: 200% 0; }
}
@media (prefers-reduced-motion: reduce) {
  .cp-input.is-streaming::before { animation: none; }
}

.cp-session-stat {
  font-size: 11px;
  color: var(--text-secondary);
  background: var(--bg-secondary, var(--bg-input));
  border-radius: 10px;
  padding: 0 7px;
  line-height: 18px;
  margin-left: 6px;
  white-space: nowrap;
}
.cp-msg-count {
  font-size: 11px;
  color: var(--text-muted);
  background: var(--bg-input);
  border-radius: 10px;
  padding: 0 6px;
  line-height: 18px;
  margin-left: 8px;
}
.cp-loadmore {
  display: block;
  width: 100%;
  margin: 8px 0;
  padding: 6px 0;
  font-size: 12px;
  color: var(--text-secondary);
  background: var(--bg-input);
  border: 1px dashed var(--border);
  border-radius: 6px;
  cursor: pointer;
}
.cp-loadmore:hover { color: var(--text-primary); border-color: var(--accent); }

</style>
